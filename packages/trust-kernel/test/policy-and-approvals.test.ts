import { describe, expect, it } from 'vitest';
import {
  AtomicApprovalCoordinator,
  computeActionDigestFromState,
  failClosedShadow,
  replayPolicyOverSnapshots,
  type ApprovalTargetState,
  type PolicyConfig,
  type PolicyEvaluationContext,
  type PolicySnapshot
} from '../src/index.ts';

const POLICY_CONFIG: PolicyConfig = {
  version: '2.0.0',
  autoApproveMaxMinor: 100_000, // $1,000
  microGraduatedMaxMinor: 50_000, // $500
  cognitiveForcingThresholdMinor: 100_000, // $1,000
  rolling24hCapMinor: 250_000, // $2,500
  minOcrConfidenceForAuto: 0.85,
  requireGoodsReceiptAboveMinor: 25_000, // $250
  rules: []
};

const CLEAN_LOW_VALUE_CTX: PolicyEvaluationContext = {
  invoiceId: 'INV-CLEAN-1',
  vendorId: 'vnd_clean',
  totalAmountMinor: 32_000, // $320 < $500 micro-grad cap
  currency: 'USD',
  minFieldOcrConfidence: 0.98,
  hasAnyRedField: false,
  hasAnyAmberField: false,
  checksumOk: true,
  bankHashVerified: true,
  isDuplicate: false,
  isStructuringBlocked: false,
  injectionDenied: false,
  hasMissingGoodsReceipt: false,
  hasPolicyConflictRequiringReview: false,
  vendorMicroGraduated: true,
  vendorCircuitBreakerTripped: false,
  isCanaryHoldout: false,
  evaluatedAtIso: '2026-12-20T12:00:00Z'
};

describe('Module 5: Fail-Closed Shadow Mode & Counterfactual Policy Replay', () => {
  it('INVARIANT: failClosedShadow() NEVER returns effective.type === "approved" in shadow, assisted_review, or halted modes', async () => {
    for (const stage of ['shadow', 'assisted_review', 'halted'] as const) {
      const res = await failClosedShadow({
        rolloutStage: stage,
        context: CLEAN_LOW_VALUE_CTX,
        config: POLICY_CONFIG
      });
      expect(res.shadowRecommendation.type).toBe('approved');
      expect(res.effective.type).not.toBe('approved');
      expect(res.effective.type).toBe('user-approval');
      if (stage === 'shadow') {
        expect(res.blindUiHideAiPills).toBe(true);
      }
    }

    // Ops Lead Shadow X-Ray toggle reveals shadow pills while remaining fail-closed
    const xray = await failClosedShadow({
      rolloutStage: 'shadow',
      context: CLEAN_LOW_VALUE_CTX,
      config: POLICY_CONFIG,
      opsLeadXRayEnabled: true
    });
    expect(xray.blindUiHideAiPills).toBe(false);
    expect(xray.effective.type).not.toBe('approved');

    // Only selective_auto_approve allows auto-approve for clean micro-graduated <$500 non-canary bills
    const live = await failClosedShadow({
      rolloutStage: 'selective_auto_approve',
      context: CLEAN_LOW_VALUE_CTX,
      config: POLICY_CONFIG
    });
    expect(live.effective.type).toBe('approved');
  });

  it('replays stored snapshots counterfactually under candidate policy thresholds', async () => {
    const snapshots: PolicySnapshot[] = [
      {
        snapshotId: 's1',
        invoiceId: 'INV-1',
        vendorId: 'vnd_clean',
        totalAmountMinor: 32_000,
        currency: 'USD',
        groundTruthHasError: false,
        groundTruthAction: 'approve',
        context: CLEAN_LOW_VALUE_CTX
      },
      {
        snapshotId: 's2',
        invoiceId: 'INV-2',
        vendorId: 'vnd_clean',
        totalAmountMinor: 48_000,
        currency: 'USD',
        groundTruthHasError: true,
        groundTruthAction: 'escalate',
        context: {
          ...CLEAN_LOW_VALUE_CTX,
          invoiceId: 'INV-2',
          totalAmountMinor: 48_000,
          bankHashVerified: false
        }
      }
    ];

    const report = await replayPolicyOverSnapshots(snapshots, POLICY_CONFIG);
    expect(report.wouldAutoApproveCount).toBe(1);
    expect(report.wouldEscalateCfoCount).toBe(1);
    expect(report.unsafeAutoApprovals).toBe(0);
    expect(report.preventedErrors).toBe(1);
  });
});

describe('Module 6: Composite actionDigest v2, Concurrency CAS, Lease Fencing & Idempotency', () => {
  const makeInitialState = (runId = 'run_2041'): ApprovalTargetState => ({
    runId,
    invoiceId: 'INV-2041',
    stateVersion: 1,
    leaseFencingToken: 1,
    status: 'pending_review',
    invoiceSnapshot: { totalMinor: 64_000, glCode: '5120' },
    poSnapshot: { poNumber: 'PO-8821', remainingQty: 10 },
    receiptSnapshot: { receiptNumber: 'GR-401', receivedQty: 10 },
    vendorBankHash: 'bank_hash_4412',
    policyVersionHash: 'pol_hash_v2'
  });

  it('concurrent approval race returns EXACTLY one 200 COMMITTED and one 409 STALE_AUTHORIZATION', async () => {
    const coord = new AtomicApprovalCoordinator();
    const state = makeInitialState('run_race');
    coord.registerRun(state);

    const payload = { totalMinor: 64_000, glCode: '5120' };
    const [d1, d2] = await Promise.all([
      computeActionDigestFromState({ state, finalPayload: payload, actorId: 'ap_alice' }),
      computeActionDigestFromState({ state, finalPayload: payload, actorId: 'ap_bob' })
    ]);

    const [r1, r2] = await Promise.all([
      coord.commitApproval({
        runId: 'run_race',
        actorId: 'ap_alice',
        action: 'approve',
        idempotencyKey: 'idem_alice_1',
        expectedStateVersion: 1,
        expectedActionDigest: d1,
        leaseFencingToken: 1,
        finalPayload: payload,
        committedAtIso: '2026-12-20T12:00:01Z'
      }),
      coord.commitApproval({
        runId: 'run_race',
        actorId: 'ap_bob',
        action: 'approve',
        idempotencyKey: 'idem_bob_1',
        expectedStateVersion: 1,
        expectedActionDigest: d2,
        leaseFencingToken: 1,
        finalPayload: payload,
        committedAtIso: '2026-12-20T12:00:01Z'
      })
    ]);

    const statuses = [r1.httpStatus, r2.httpStatus].sort();
    expect(statuses).toEqual([200, 409]);
    expect(coord.getOutboxEvents()).toHaveLength(1);
  });

  it('returns 409 STALE_AUTHORIZATION with field-level diff when vendor bank or PO changes mid-flight', async () => {
    const coord = new AtomicApprovalCoordinator();
    const state = makeInitialState('run_drift');
    coord.registerRun(state);

    const payload = { totalMinor: 64_000, glCode: '5120' };
    const staleDigest = await computeActionDigestFromState({
      state,
      finalPayload: payload,
      actorId: 'ap_alice'
    });

    // External mid-flight drift: vendor bank hash updated in ERP while reviewer tab was open
    coord.mutateExternalState('run_drift', {
      vendorBankHash: 'bank_hash_hijacked_9999'
    });

    const res = await coord.commitApproval({
      runId: 'run_drift',
      actorId: 'ap_alice',
      action: 'approve',
      idempotencyKey: 'idem_drift_1',
      expectedStateVersion: 1,
      expectedActionDigest: staleDigest,
      leaseFencingToken: 1,
      finalPayload: payload,
      committedAtIso: '2026-12-20T12:05:00Z'
    });

    expect(res.httpStatus).toBe(409);
    expect(res.code).toBe('STALE_AUTHORIZATION');
    expect(res.fieldDiff?.some((d) => d.field === 'vendorBankHash')).toBe(true);
    expect(coord.getOutboxEvents()).toHaveLength(0);
  });

  it('enforces idempotency replay (200) vs payload mismatch (422) and lease fencing token (409)', async () => {
    const coord = new AtomicApprovalCoordinator();
    const state = makeInitialState('run_idem');
    coord.registerRun(state);

    const payload = { totalMinor: 64_000, glCode: '5120' };
    const digest = await computeActionDigestFromState({
      state,
      finalPayload: payload,
      actorId: 'ap_alice'
    });

    const first = await coord.commitApproval({
      runId: 'run_idem',
      actorId: 'ap_alice',
      action: 'approve',
      idempotencyKey: 'idem_key_42',
      expectedStateVersion: 1,
      expectedActionDigest: digest,
      leaseFencingToken: 1,
      finalPayload: payload,
      committedAtIso: '2026-12-20T12:00:00Z'
    });
    expect(first.httpStatus).toBe(200);

    // Exact retry returns 200 IDEMPOTENT_REPLAY
    const replay = await coord.commitApproval({
      runId: 'run_idem',
      actorId: 'ap_alice',
      action: 'approve',
      idempotencyKey: 'idem_key_42',
      expectedStateVersion: 1,
      expectedActionDigest: digest,
      leaseFencingToken: 1,
      finalPayload: payload,
      committedAtIso: '2026-12-20T12:00:02Z'
    });
    expect(replay.httpStatus).toBe(200);
    expect(replay.code).toBe('IDEMPOTENT_REPLAY');

    // Reusing same idempotency key with tampered amount returns 422!
    const mismatch = await coord.commitApproval({
      runId: 'run_idem',
      actorId: 'ap_alice',
      action: 'approve',
      idempotencyKey: 'idem_key_42',
      expectedStateVersion: 1,
      expectedActionDigest: digest,
      leaseFencingToken: 1,
      finalPayload: { totalMinor: 99_999, glCode: '5120' },
      committedAtIso: '2026-12-20T12:00:03Z'
    });
    expect(mismatch.httpStatus).toBe(422);
    expect(mismatch.code).toBe('IDEMPOTENCY_PAYLOAD_MISMATCH');

    // Stale lease fencing token rejected
    const state2 = makeInitialState('run_lease');
    coord.registerRun(state2);
    coord.issueLeaseToken('run_lease'); // bumps to 2
    const dLease = await computeActionDigestFromState({
      state: state2,
      finalPayload: payload,
      actorId: 'ap_alice'
    });
    const staleLease = await coord.commitApproval({
      runId: 'run_lease',
      actorId: 'ap_alice',
      action: 'approve',
      idempotencyKey: 'idem_lease_1',
      expectedStateVersion: 1,
      expectedActionDigest: dLease,
      leaseFencingToken: 1, // stale!
      finalPayload: payload,
      committedAtIso: '2026-12-20T12:00:04Z'
    });
    expect(staleLease.httpStatus).toBe(409);
    expect(staleLease.code).toBe('STALE_LEASE_FENCING');
  });
});
