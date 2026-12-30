import { hmacSha256Hex, sha256JcsHex, verifyHmacSha256Hex } from '../crypto/jcs.ts';
import type { FieldDiffEntry } from '../approvals/action-digest.ts';
import type { RolloutStage } from '../types.ts';

export const GENESIS_HASH = '0'.repeat(64);

export interface LedgerEntryInput {
  workspaceId: string;
  entryId: string;
  timestampIso: string;
  actorId: string;
  invoiceId: string;
  action:
    | 'INGESTED'
    | 'EVALUATED'
    | 'SHADOW_LOGGED'
    | 'EDITED'
    | 'APPROVED'
    | 'AUTO_APPROVED'
    | 'REJECTED'
    | 'ESCALATED_CFO'
    | 'STALE_AUTH_REJECTED'
    | 'CIRCUIT_BREAKER_TRIPPED'
    | 'RULE_PROMOTED'
    | 'RULE_ROLLED_BACK';
  rolloutStage: RolloutStage;
  policyVersionHash: string;
  actionDigest: string;
  fieldDiff: FieldDiffEntry[];
  payload: Record<string, unknown>;
}

export interface LedgerEntry extends LedgerEntryInput {
  seq: number;
  prevHash: string;
  entryHash: string;
}

export interface LedgerHead {
  workspaceId: string;
  lastSeq: number;
  lastEntryHash: string;
  updatedAtIso: string;
}

export interface SignedCheckpoint {
  workspaceId: string;
  seq: number;
  entryHash: string;
  createdAtIso: string;
  hmacSignature: string;
}

export interface LedgerVerificationResult {
  valid: boolean;
  checkedEntries: number;
  checkedCheckpoints: number;
  brokenAtSeq?: number;
  reason: string;
}

export async function computeLedgerEntryHash(
  entryWithoutHash: Omit<LedgerEntry, 'entryHash'>
): Promise<string> {
  return sha256JcsHex({
    seq: entryWithoutHash.seq,
    workspaceId: entryWithoutHash.workspaceId,
    entryId: entryWithoutHash.entryId,
    timestampIso: entryWithoutHash.timestampIso,
    actorId: entryWithoutHash.actorId,
    invoiceId: entryWithoutHash.invoiceId,
    action: entryWithoutHash.action,
    rolloutStage: entryWithoutHash.rolloutStage,
    policyVersionHash: entryWithoutHash.policyVersionHash,
    actionDigest: entryWithoutHash.actionDigest,
    fieldDiff: entryWithoutHash.fieldDiff,
    payload: entryWithoutHash.payload,
    prevHash: entryWithoutHash.prevHash
  });
}

export async function signLedgerCheckpoint(params: {
  workspaceId: string;
  seq: number;
  entryHash: string;
  createdAtIso: string;
  secret: string;
}): Promise<SignedCheckpoint> {
  const message = JSON.stringify({
    workspaceId: params.workspaceId,
    seq: params.seq,
    entryHash: params.entryHash,
    createdAtIso: params.createdAtIso
  });
  const hmacSignature = await hmacSha256Hex(params.secret, message);
  return {
    workspaceId: params.workspaceId,
    seq: params.seq,
    entryHash: params.entryHash,
    createdAtIso: params.createdAtIso,
    hmacSignature
  };
}

/**
 * Verifies full SHA-256 RFC-8785 JCS hash chain continuity AND optional HMAC-SHA256 checkpoints.
 * Catches both 1-bit payload tampering AND full-table history rewrites.
 */
export async function verifyLedgerChain(params: {
  entries: LedgerEntry[];
  checkpoints?: SignedCheckpoint[];
  checkpointSecret?: string;
}): Promise<LedgerVerificationResult> {
  const sorted = [...params.entries].sort((a, b) => a.seq - b.seq);
  let expectedPrev = GENESIS_HASH;
  const bySeq = new Map<number, LedgerEntry>();

  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i]!;
    const expectedSeq = i + 1;
    if (entry.seq !== expectedSeq) {
      return {
        valid: false,
        checkedEntries: i,
        checkedCheckpoints: 0,
        brokenAtSeq: expectedSeq,
        reason: `Sequence gap/mismatch at position ${expectedSeq} (found seq ${entry.seq}).`
      };
    }

    if (entry.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedEntries: i,
        checkedCheckpoints: 0,
        brokenAtSeq: entry.seq,
        reason: `Hash chain link broken at seq #${entry.seq}: prevHash does not match prior entryHash.`
      };
    }

    const { entryHash, ...withoutHash } = entry;
    const recomputed = await computeLedgerEntryHash(withoutHash);
    if (recomputed !== entryHash) {
      return {
        valid: false,
        checkedEntries: i,
        checkedCheckpoints: 0,
        brokenAtSeq: entry.seq,
        reason: `TAMPER DETECTED at seq #${entry.seq} (${entry.invoiceId}): recomputed SHA-256 does not match stored entryHash.`
      };
    }

    bySeq.set(entry.seq, entry);
    expectedPrev = entryHash;
  }

  let checkedCheckpoints = 0;
  if (params.checkpoints && params.checkpoints.length > 0) {
    if (!params.checkpointSecret) {
      return {
        valid: false,
        checkedEntries: sorted.length,
        checkedCheckpoints: 0,
        reason: 'Checkpoint secret required to verify signed checkpoints.'
      };
    }
    for (const cp of params.checkpoints) {
      const message = JSON.stringify({
        workspaceId: cp.workspaceId,
        seq: cp.seq,
        entryHash: cp.entryHash,
        createdAtIso: cp.createdAtIso
      });
      const sigOk = await verifyHmacSha256Hex(
        params.checkpointSecret,
        message,
        cp.hmacSignature
      );
      if (!sigOk) {
        return {
          valid: false,
          checkedEntries: sorted.length,
          checkedCheckpoints,
          brokenAtSeq: cp.seq,
          reason: `CHECKPOINT_SIGNATURE_INVALID at seq #${cp.seq}: HMAC verification failed.`
        };
      }
      const target = bySeq.get(cp.seq);
      if (!target || target.entryHash !== cp.entryHash) {
        return {
          valid: false,
          checkedEntries: sorted.length,
          checkedCheckpoints,
          brokenAtSeq: cp.seq,
          reason: `FULL_TABLE_REWRITE_DETECTED at seq #${cp.seq}: stored entryHash diverges from signed HMAC checkpoint.`
        };
      }
      checkedCheckpoints++;
    }
  }

  return {
    valid: true,
    checkedEntries: sorted.length,
    checkedCheckpoints,
    reason:
      sorted.length === 0
        ? 'Empty ledger verified.'
        : `Verified ${sorted.length} hash-chained ledger entries and ${checkedCheckpoints} HMAC checkpoint(s) with 0 breaks.`
  };
}

/**
 * Isomorphic append-only hash-chain ledger (works identically in browser & Node).
 */
export class InMemoryHashChainLedger {
  private entries: LedgerEntry[] = [];
  private head: LedgerHead;
  private checkpoints: SignedCheckpoint[] = [];
  private readonly workspaceId: string;
  private readonly checkpointSecret: string;

  constructor(workspaceId: string, checkpointSecret = 'proofledger-local-checkpoint-hmac-v2') {
    this.workspaceId = workspaceId;
    this.checkpointSecret = checkpointSecret;
    this.head = {
      workspaceId,
      lastSeq: 0,
      lastEntryHash: GENESIS_HASH,
      updatedAtIso: new Date(0).toISOString()
    };
  }

  static fromSnapshot(params: {
    workspaceId: string;
    entries: LedgerEntry[];
    checkpoints: SignedCheckpoint[];
    checkpointSecret?: string;
  }): InMemoryHashChainLedger {
    const ledger = new InMemoryHashChainLedger(params.workspaceId, params.checkpointSecret);
    ledger.entries = structuredClone(params.entries);
    ledger.checkpoints = structuredClone(params.checkpoints);
    const last = ledger.entries[ledger.entries.length - 1];
    if (last) {
      ledger.head = {
        workspaceId: params.workspaceId,
        lastSeq: last.seq,
        lastEntryHash: last.entryHash,
        updatedAtIso: last.timestampIso
      };
    }
    return ledger;
  }

  async append(input: Omit<LedgerEntryInput, 'workspaceId'>): Promise<LedgerEntry> {
    const seq = this.head.lastSeq + 1;
    const prevHash = this.head.lastEntryHash;
    const base: Omit<LedgerEntry, 'entryHash'> = {
      ...input,
      workspaceId: this.workspaceId,
      seq,
      prevHash
    };
    const entryHash = await computeLedgerEntryHash(base);
    const fullEntry: LedgerEntry = { ...base, entryHash };
    this.entries.push(fullEntry);
    this.head = {
      workspaceId: this.workspaceId,
      lastSeq: seq,
      lastEntryHash: entryHash,
      updatedAtIso: input.timestampIso
    };
    return structuredClone(fullEntry);
  }

  async createCheckpoint(createdAtIso = new Date().toISOString()): Promise<SignedCheckpoint> {
    if (this.head.lastSeq === 0) {
      throw new Error('Cannot create checkpoint on empty ledger.');
    }
    const cp = await signLedgerCheckpoint({
      workspaceId: this.workspaceId,
      seq: this.head.lastSeq,
      entryHash: this.head.lastEntryHash,
      createdAtIso,
      secret: this.checkpointSecret
    });
    this.checkpoints.push(cp);
    return structuredClone(cp);
  }

  async verify(): Promise<LedgerVerificationResult> {
    return verifyLedgerChain({
      entries: this.entries,
      checkpoints: this.checkpoints,
      checkpointSecret: this.checkpointSecret
    });
  }

  getEntries(): LedgerEntry[] {
    return structuredClone(this.entries);
  }

  getHead(): LedgerHead {
    return structuredClone(this.head);
  }

  getCheckpoints(): SignedCheckpoint[] {
    return structuredClone(this.checkpoints);
  }

  /**
   * Sandbox/Evaluator helper: flips 1 bit in a target entry's payload WITHOUT updating hashes,
   * proving verify() catches tampering instantaneously.
   */
  simulateOneBitTamper(seq: number): void {
    const target = this.entries.find((e) => e.seq === seq);
    if (!target) {
      throw new Error(`No ledger entry at seq #${seq}`);
    }
    const currentAmount = target.payload.totalAmountMinor;
    if (typeof currentAmount === 'number') {
      target.payload.totalAmountMinor = currentAmount ^ 1;
    } else {
      target.payload._tamperedBit = true;
    }
  }
}
