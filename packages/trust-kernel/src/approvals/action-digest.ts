import { sha256JcsHex } from '../crypto/jcs.ts';

export interface CompositeDigestComponents {
  invoiceDigest: string;
  poDigest: string;
  receiptDigest: string;
  vendorBankHash: string;
  policyVersionHash: string;
  finalPayloadHash: string;
  actorId: string;
  stateVersion: number;
}

export interface FieldDiffEntry {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ApprovalTargetState {
  runId: string;
  invoiceId: string;
  stateVersion: number;
  leaseFencingToken: number;
  status: 'pending_review' | 'approved' | 'rejected' | 'escalated';
  invoiceSnapshot: Record<string, unknown>;
  poSnapshot: Record<string, unknown>;
  receiptSnapshot: Record<string, unknown>;
  vendorBankHash: string;
  policyVersionHash: string;
}

export interface ApprovalCommitRequest {
  runId: string;
  actorId: string;
  action: 'approve' | 'edit_then_approve' | 'reject' | 'escalate';
  idempotencyKey: string;
  expectedStateVersion: number;
  expectedActionDigest: string;
  leaseFencingToken: number;
  finalPayload: Record<string, unknown>;
  committedAtIso: string;
}

export interface OutboxEvent {
  eventId: string;
  runId: string;
  invoiceId: string;
  eventType: 'PAYMENT_RELEASED' | 'INVOICE_REJECTED' | 'INVOICE_ESCALATED';
  actionDigest: string;
  payloadHash: string;
  createdAtIso: string;
  dispatched: boolean;
}

export interface ApprovalCommitResult {
  httpStatus: 200 | 409 | 422;
  code:
    | 'COMMITTED'
    | 'IDEMPOTENT_REPLAY'
    | 'STALE_AUTHORIZATION'
    | 'STALE_LEASE_FENCING'
    | 'IDEMPOTENCY_PAYLOAD_MISMATCH'
    | 'RUN_NOT_FOUND';
  actionDigest?: string;
  newStateVersion?: number;
  fieldDiff?: FieldDiffEntry[];
  outboxEvent?: OutboxEvent;
  message: string;
}

/**
 * Clean first-principles RFC 8785 JCS + SHA-256 composite actionDigest v2.
 * Covers invoice, PO, receipt, vendor bank hash, policy version, human edits payload, actor, and state version.
 */
export async function computeCompositeActionDigest(
  components: CompositeDigestComponents
): Promise<string> {
  return sha256JcsHex({
    v: 2,
    invoiceDigest: components.invoiceDigest,
    poDigest: components.poDigest,
    receiptDigest: components.receiptDigest,
    vendorBankHash: components.vendorBankHash,
    policyVersionHash: components.policyVersionHash,
    finalPayloadHash: components.finalPayloadHash,
    actorId: components.actorId,
    stateVersion: components.stateVersion
  });
}

export async function computeActionDigestFromState(params: {
  state: ApprovalTargetState;
  finalPayload: Record<string, unknown>;
  actorId: string;
}): Promise<string> {
  const [invoiceDigest, poDigest, receiptDigest, finalPayloadHash] = await Promise.all([
    sha256JcsHex(params.state.invoiceSnapshot),
    sha256JcsHex(params.state.poSnapshot),
    sha256JcsHex(params.state.receiptSnapshot),
    sha256JcsHex(params.finalPayload)
  ]);

  return computeCompositeActionDigest({
    invoiceDigest,
    poDigest,
    receiptDigest,
    vendorBankHash: params.state.vendorBankHash,
    policyVersionHash: params.state.policyVersionHash,
    finalPayloadHash,
    actorId: params.actorId,
    stateVersion: params.state.stateVersion
  });
}

export function computeFieldDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  prefix = ''
): FieldDiffEntry[] {
  const diffs: FieldDiffEntry[] = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of [...keys].sort()) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    const bVal = before[key];
    const aVal = after[key];
    if (
      bVal &&
      aVal &&
      typeof bVal === 'object' &&
      typeof aVal === 'object' &&
      !Array.isArray(bVal) &&
      !Array.isArray(aVal)
    ) {
      diffs.push(
        ...computeFieldDiff(
          bVal as Record<string, unknown>,
          aVal as Record<string, unknown>,
          fullKey
        )
      );
    } else if (JSON.stringify(bVal) !== JSON.stringify(aVal)) {
      diffs.push({ field: fullKey, before: bVal, after: aVal });
    }
  }
  return diffs;
}

interface StoredIdempotencyRecord {
  requestHash: string;
  result: ApprovalCommitResult;
}

/**
 * In-memory atomic CAS + Lease Fencing + Idempotency + Transactional Outbox coordinator.
 * Serializes concurrent commits per runId so two simultaneous approvals yield exactly one 200 and one 409.
 */
export class AtomicApprovalCoordinator {
  private readonly states = new Map<string, ApprovalTargetState>();
  private readonly baselineSnapshots = new Map<string, ApprovalTargetState>();
  private readonly idempotency = new Map<string, StoredIdempotencyRecord>();
  private readonly outbox: OutboxEvent[] = [];
  private readonly locks = new Map<string, Promise<void>>();

  registerRun(state: ApprovalTargetState): void {
    const clone = structuredClone(state);
    this.states.set(state.runId, clone);
    this.baselineSnapshots.set(state.runId, structuredClone(state));
  }

  getState(runId: string): ApprovalTargetState | undefined {
    const s = this.states.get(runId);
    return s ? structuredClone(s) : undefined;
  }

  getOutboxEvents(): OutboxEvent[] {
    return structuredClone(this.outbox);
  }

  /**
   * Simulates mid-flight external mutation (PO edited in ERP, vendor bank changed, policy updated)
   * without notifying the already-open reviewer tab.
   */
  mutateExternalState(
    runId: string,
    patch: Partial<
      Pick<
        ApprovalTargetState,
        'invoiceSnapshot' | 'poSnapshot' | 'receiptSnapshot' | 'vendorBankHash' | 'policyVersionHash'
      >
    >
  ): ApprovalTargetState {
    const current = this.states.get(runId);
    if (!current) {
      throw new Error(`Unknown runId: ${runId}`);
    }
    const updated: ApprovalTargetState = {
      ...current,
      ...patch,
      stateVersion: current.stateVersion + 1
    };
    this.states.set(runId, updated);
    return structuredClone(updated);
  }

  issueLeaseToken(runId: string): number {
    const current = this.states.get(runId);
    if (!current) {
      throw new Error(`Unknown runId: ${runId}`);
    }
    current.leaseFencingToken += 1;
    return current.leaseFencingToken;
  }

  /**
   * Atomic CAS execution serialized per runId.
   * Checks:
   * 1. Idempotency key + request_hash (422 on payload mismatch; 200 on exact replay).
   * 2. Lease fencing token (409 STALE_LEASE_FENCING if superseded).
   * 3. stateVersion + composite actionDigest CAS (409 STALE_AUTHORIZATION with field-level diff on drift).
   * 4. Atomic state transition + transactional outbox_events append.
   */
  async commitApproval(req: ApprovalCommitRequest): Promise<ApprovalCommitResult> {
    const prev = this.locks.get(req.runId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chain = prev.then(() => next);
    this.locks.set(req.runId, chain);

    await prev;
    try {
      return await this.commitApprovalLocked(req);
    } finally {
      release();
      if (this.locks.get(req.runId) === chain) {
        this.locks.delete(req.runId);
      }
    }
  }

  private async commitApprovalLocked(req: ApprovalCommitRequest): Promise<ApprovalCommitResult> {
    const requestHash = await sha256JcsHex({
      runId: req.runId,
      actorId: req.actorId,
      action: req.action,
      finalPayload: req.finalPayload
    });

    const existingIdem = this.idempotency.get(req.idempotencyKey);
    if (existingIdem) {
      if (existingIdem.requestHash !== requestHash) {
        return {
          httpStatus: 422,
          code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
          message: `Idempotency key "${req.idempotencyKey}" was already used with a different request payload.`
        };
      }
      return {
        ...existingIdem.result,
        code: 'IDEMPOTENT_REPLAY',
        message: 'Idempotent replay: returning previously committed authorization.'
      };
    }

    const current = this.states.get(req.runId);
    if (!current) {
      return {
        httpStatus: 409,
        code: 'RUN_NOT_FOUND',
        message: `Approval run "${req.runId}" does not exist.`
      };
    }

    if (req.leaseFencingToken < current.leaseFencingToken) {
      return {
        httpStatus: 409,
        code: 'STALE_LEASE_FENCING',
        message: `Lease fencing token (${req.leaseFencingToken}) is stale; current fencing token is ${current.leaseFencingToken}.`
      };
    }

    const currentDigest = await computeActionDigestFromState({
      state: current,
      finalPayload: req.finalPayload,
      actorId: req.actorId
    });

    if (
      current.stateVersion !== req.expectedStateVersion ||
      currentDigest !== req.expectedActionDigest ||
      current.status !== 'pending_review'
    ) {
      const baseline = this.baselineSnapshots.get(req.runId);
      const fieldDiff: FieldDiffEntry[] = [];
      if (baseline) {
        fieldDiff.push(
          ...computeFieldDiff(
            {
              status: baseline.status,
              stateVersion: baseline.stateVersion,
              vendorBankHash: baseline.vendorBankHash,
              policyVersionHash: baseline.policyVersionHash,
              invoice: baseline.invoiceSnapshot,
              po: baseline.poSnapshot,
              receipt: baseline.receiptSnapshot
            },
            {
              status: current.status,
              stateVersion: current.stateVersion,
              vendorBankHash: current.vendorBankHash,
              policyVersionHash: current.policyVersionHash,
              invoice: current.invoiceSnapshot,
              po: current.poSnapshot,
              receipt: current.receiptSnapshot
            }
          )
        );
      }

      return {
        httpStatus: 409,
        code: 'STALE_AUTHORIZATION',
        fieldDiff,
        message:
          current.status !== 'pending_review'
            ? `Authorization rejected: invoice was already ${current.status} (state v${current.stateVersion}).`
            : `409 STALE_AUTHORIZATION: underlying invoice, PO, receipt, vendor bank, or policy changed mid-flight (${fieldDiff.length} field(s) drifted).`
      };
    }

    // Atomic state transition + transactional outbox insert
    const nextStatus: ApprovalTargetState['status'] =
      req.action === 'reject'
        ? 'rejected'
        : req.action === 'escalate'
          ? 'escalated'
          : 'approved';

    current.status = nextStatus;
    current.stateVersion += 1;

    const payloadHash = await sha256JcsHex(req.finalPayload);
    const eventId = (await sha256JcsHex({ runId: req.runId, currentDigest, ts: req.committedAtIso })).slice(
      0,
      20
    );

    const outboxEvent: OutboxEvent = {
      eventId: `outbox_${eventId}`,
      runId: req.runId,
      invoiceId: current.invoiceId,
      eventType:
        nextStatus === 'approved'
          ? 'PAYMENT_RELEASED'
          : nextStatus === 'rejected'
            ? 'INVOICE_REJECTED'
            : 'INVOICE_ESCALATED',
      actionDigest: currentDigest,
      payloadHash,
      createdAtIso: req.committedAtIso,
      dispatched: false
    };
    this.outbox.push(outboxEvent);

    const result: ApprovalCommitResult = {
      httpStatus: 200,
      code: 'COMMITTED',
      actionDigest: currentDigest,
      newStateVersion: current.stateVersion,
      outboxEvent,
      message: `Committed ${req.action} atomically (v${current.stateVersion}, outbox ${outboxEvent.eventId}).`
    };

    this.idempotency.set(req.idempotencyKey, { requestHash, result });
    return result;
  }
}
