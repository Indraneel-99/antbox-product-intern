import { describe, expect, it } from 'vitest';
import {
  computeExactEProcessInterval,
  computeVendorTrustMetrics,
  createInitialVendorTrust,
  distillTier1bRule,
  dryRunTier1bRule,
  evaluateRolloutGate,
  evaluateVendorMicroGraduation,
  getAdaptiveCanaryRate,
  recordVendorOutcome,
  rollbackTier1bRule,
  type RolloutObservation
} from '../src/index.ts';

describe('Module 8: Discounted Beta-Binomial, Instant Circuit Breaker, Adaptive Canary & Tier 1B Distillation', () => {
  it('trips Instant Circuit Breaker on 1 silent error (beta += 10, 10-invoice cooldown) and decays old history (gamma = 0.95)', () => {
    let v = createInitialVendorTrust('vnd_1', 'Northstar Packaging');
    for (let i = 0; i < 25; i++) {
      v = recordVendorOutcome(v, 'clean_verified');
    }
    expect(computeVendorTrustMetrics(v).eligibleForMicroGraduation).toBe(true);
    expect(getAdaptiveCanaryRate(v.totalVerifiedInvoices)).toBe(0.1);

    // 1 single silent error IMMEDIATELY demotes vendor & enforces 10 clean verified invoices
    v = recordVendorOutcome(v, 'silent_error', '2026-12-20T12:00:00Z');
    const afterTrip = computeVendorTrustMetrics(v);
    expect(afterTrip.circuitBreakerActive).toBe(true);
    expect(v.circuitBreakerRemainingClean).toBe(10);
    expect(afterTrip.eligibleForMicroGraduation).toBe(false);
    expect(afterTrip.posteriorMean).toBeLessThan(0.65);

    // Adaptive blind canary never drops to 0% (20% -> 10% -> 5%)
    expect(getAdaptiveCanaryRate(5)).toBe(0.2);
    expect(getAdaptiveCanaryRate(50)).toBe(0.1);
    expect(getAdaptiveCanaryRate(500)).toBe(0.05);
  });

  it('distills Tier 1B GL-only rules after >= 2 matching edits while blocking Tier 0 financial rule poisoning', () => {
    const { proposedRules, rejectedUnsafeOverrides } = distillTier1bRule([
      {
        overrideId: 'ov1',
        vendorId: 'vnd_1',
        invoiceId: 'INV-1',
        fieldKey: 'gl_code',
        fieldTier: 'tier1b_classification',
        fromValue: '6100',
        toValue: '5120',
        actorId: 'ap_lead',
        timestampIso: '2026-12-10T10:00:00Z'
      },
      {
        overrideId: 'ov2',
        vendorId: 'vnd_1',
        invoiceId: 'INV-2',
        fieldKey: 'gl_code',
        fieldTier: 'tier1b_classification',
        fromValue: '6100',
        toValue: '5120',
        actorId: 'ap_lead',
        timestampIso: '2026-12-15T10:00:00Z'
      },
      {
        overrideId: 'ov_unsafe',
        vendorId: 'vnd_1',
        invoiceId: 'INV-3',
        fieldKey: 'remit_bank_last4',
        fieldTier: 'tier0_financial',
        fromValue: '4412',
        toValue: '9999',
        actorId: 'ap_lead',
        timestampIso: '2026-12-16T10:00:00Z'
      }
    ]);

    expect(proposedRules).toHaveLength(1);
    expect(proposedRules[0]!.toValue).toBe('5120');
    expect(rejectedUnsafeOverrides).toHaveLength(1);
    expect(rejectedUnsafeOverrides[0]!.reason).toContain('BLOCKED_NON_TIER1B_DISTILLATION');

    const preview = dryRunTier1bRule(proposedRules[0]!, [
      { invoiceId: 'INV-10', vendorId: 'vnd_1', glCode: '6100', costCenter: 'OPS' },
      { invoiceId: 'INV-11', vendorId: 'vnd_1', glCode: '5120', costCenter: 'OPS' }
    ]);
    expect(preview.matchCount).toBe(1);
    expect(preview.matchedInvoiceIds).toEqual(['INV-10']);

    const rolledBack = rollbackTier1bRule(proposedRules[0]!);
    expect(rolledBack.status).toBe('rolled_back');
  });
});

describe('Module 9: Exact Finite-Sample E-Process & Two-Level Rollout Gate', () => {
  const EPOCH = { policyVersionHash: 'pol_v2', modelVersion: 'gemini-2.5-flash-001' };

  const makeCleanObs = (count: number, epoch = EPOCH): RolloutObservation[] =>
    Array.from({ length: count }, (_, i) => ({
      invoiceId: `INV-${i + 1}`,
      vendorId: `vnd_${i % 5}`,
      amountMinor: 35_000,
      hadHumanOverride: false,
      hadSilentError: false,
      silentErrorAmountMinor: 0,
      epoch
    }));

  it('n=60, k=0 produces NO false promote AND NO false kill (fixes v1 AsympCS collapse & inverted kill bug)', () => {
    const decision = evaluateRolloutGate({
      epoch: EPOCH,
      observations: makeCleanObs(60)
    });

    expect(decision.verdict).toBe('CONTINUE_OBSERVING');
    expect(decision.silentError.lcb).toBe(0);
    expect(decision.silentError.ucb).toBeGreaterThan(0.015);
    expect(decision.circuitBreakerTripped).toBe(false);

    // Valid from n = 1 with k = 0 (no NaN, no zero-variance collapse)
    const n1 = computeExactEProcessInterval({ n: 1, k: 0, threshold: 0.015 });
    expect(n1.lcb).toBe(0);
    expect(n1.ucb).toBeGreaterThan(0.05);
    expect(Number.isFinite(n1.ucb)).toBe(true);
  });

  it('promotes cleanly once sufficient clean evidence accumulates (UCB < 1.5% & UCB_override < 12%)', () => {
    const decision = evaluateRolloutGate({
      epoch: EPOCH,
      observations: makeCleanObs(380)
    });

    expect(decision.verdict).toBe('PROMOTE');
    expect(decision.silentError.ucb).toBeLessThan(0.015);
    expect(decision.overrideRate.ucb).toBeLessThan(0.12);
  });

  it('kills immediately on monetary circuit breaker (>$100 silent error) or elevated LCB, and enforces epoch pinning', () => {
    const obsWithSevereError = makeCleanObs(30);
    obsWithSevereError.push({
      invoiceId: 'INV-BAD',
      vendorId: 'vnd_1',
      amountMinor: 45_000,
      hadHumanOverride: false,
      hadSilentError: true,
      silentErrorAmountMinor: 15_000, // $150 > $100 breaker
      epoch: EPOCH
    });
    const killed = evaluateRolloutGate({ epoch: EPOCH, observations: obsWithSevereError });
    expect(killed.verdict).toBe('KILL_ROLLBACK');
    expect(killed.circuitBreakerTripped).toBe(true);

    // Stale observations from a previous policyVersionHash are ignored by epoch pinning
    const staleObs = makeCleanObs(400, { policyVersionHash: 'pol_OLD_v1', modelVersion: 'old' });
    const pinned = evaluateRolloutGate({ epoch: EPOCH, observations: staleObs });
    expect(pinned.totalInEpoch).toBe(0);
    expect(pinned.ignoredStaleEpochCount).toBe(400);
    expect(pinned.verdict).toBe('CONTINUE_OBSERVING');

    // Per-vendor micro-graduation: n>=20, <$500, 0 silent errors
    expect(
      evaluateVendorMicroGraduation({
        vendorId: 'vnd_1',
        verifiedInvoiceCount: 22,
        silentErrorCount: 0,
        circuitBreakerActive: false,
        invoiceAmountMinor: 42_000
      }).eligible
    ).toBe(true);

    expect(
      evaluateVendorMicroGraduation({
        vendorId: 'vnd_1',
        verifiedInvoiceCount: 22,
        silentErrorCount: 0,
        circuitBreakerActive: false,
        invoiceAmountMinor: 50_000 // >= $500 rejected
      }).eligible
    ).toBe(false);
  });
});
