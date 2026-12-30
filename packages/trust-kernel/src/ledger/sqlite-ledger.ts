import { DatabaseSync } from 'node:sqlite';
import {
  computeLedgerEntryHash,
  GENESIS_HASH,
  signLedgerCheckpoint,
  verifyLedgerChain,
  type LedgerEntry,
  type LedgerEntryInput,
  type LedgerHead,
  type LedgerVerificationResult,
  type SignedCheckpoint
} from './hash-chain.ts';
import type { OutboxEvent } from '../approvals/action-digest.ts';

/**
 * Node.js built-in node:sqlite (DatabaseSync) adapter with real database-level
 * BEFORE UPDATE and BEFORE DELETE immutability triggers on audit_ledger.
 *
 * NOTE: Node-only module exported via "@proofledger/trust-kernel/sqlite" so browser builds stay 100% isomorphic.
 */
export class SqliteImmutableLedger {
  readonly db: DatabaseSync;
  private readonly checkpointSecret: string;

  constructor(
    dbPath = ':memory:',
    checkpointSecret = 'proofledger-sqlite-checkpoint-hmac-v2'
  ) {
    this.db = new DatabaseSync(dbPath);
    this.checkpointSecret = checkpointSecret;
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS ledger_heads (
        workspace_id TEXT PRIMARY KEY,
        last_seq INTEGER NOT NULL,
        last_entry_hash TEXT NOT NULL,
        updated_at_iso TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_ledger (
        workspace_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        entry_id TEXT NOT NULL,
        timestamp_iso TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        action TEXT NOT NULL,
        rollout_stage TEXT NOT NULL,
        policy_version_hash TEXT NOT NULL,
        action_digest TEXT NOT NULL,
        field_diff_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        PRIMARY KEY (workspace_id, seq)
      );

      CREATE TABLE IF NOT EXISTS ledger_checkpoints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        entry_hash TEXT NOT NULL,
        created_at_iso TEXT NOT NULL,
        hmac_signature TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outbox_events (
        event_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        action_digest TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        created_at_iso TEXT NOT NULL,
        dispatched INTEGER NOT NULL DEFAULT 0
      );

      CREATE TRIGGER IF NOT EXISTS prevent_audit_ledger_update
      BEFORE UPDATE ON audit_ledger
      BEGIN
        SELECT RAISE(ABORT, 'AUDIT_LEDGER_IMMUTABLE_UPDATE_FORBIDDEN');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_audit_ledger_delete
      BEFORE DELETE ON audit_ledger
      BEGIN
        SELECT RAISE(ABORT, 'AUDIT_LEDGER_IMMUTABLE_DELETE_FORBIDDEN');
      END;
    `);
  }

  getHead(workspaceId: string): LedgerHead {
    const stmt = this.db.prepare(
      `SELECT workspace_id, last_seq, last_entry_hash, updated_at_iso FROM ledger_heads WHERE workspace_id = ?`
    );
    const row = stmt.get(workspaceId) as
      | {
          workspace_id: string;
          last_seq: number;
          last_entry_hash: string;
          updated_at_iso: string;
        }
      | undefined;

    if (!row) {
      return {
        workspaceId,
        lastSeq: 0,
        lastEntryHash: GENESIS_HASH,
        updatedAtIso: new Date(0).toISOString()
      };
    }

    return {
      workspaceId: row.workspace_id,
      lastSeq: row.last_seq,
      lastEntryHash: row.last_entry_hash,
      updatedAtIso: row.updated_at_iso
    };
  }

  /**
   * Appends a ledger entry, advances ledger_heads, and optionally inserts an outbox_events row
   * inside a single atomic IMMEDIATE SQLite transaction.
   */
  async appendAtomic(
    input: LedgerEntryInput,
    outboxEvent?: OutboxEvent
  ): Promise<LedgerEntry> {
    const head = this.getHead(input.workspaceId);
    const seq = head.lastSeq + 1;
    const prevHash = head.lastEntryHash;

    const base: Omit<LedgerEntry, 'entryHash'> = {
      ...input,
      seq,
      prevHash
    };
    const entryHash = await computeLedgerEntryHash(base);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Re-verify head inside transaction to guard against concurrent writers
      const txHead = this.getHead(input.workspaceId);
      if (txHead.lastSeq !== head.lastSeq || txHead.lastEntryHash !== head.lastEntryHash) {
        throw new Error('CONCURRENT_LEDGER_HEAD_CONFLICT');
      }

      this.db
        .prepare(
          `INSERT INTO audit_ledger (
            workspace_id, seq, entry_id, timestamp_iso, actor_id, invoice_id, action,
            rollout_stage, policy_version_hash, action_digest, field_diff_json,
            payload_json, prev_hash, entry_hash
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.workspaceId,
          seq,
          input.entryId,
          input.timestampIso,
          input.actorId,
          input.invoiceId,
          input.action,
          input.rolloutStage,
          input.policyVersionHash,
          input.actionDigest,
          JSON.stringify(input.fieldDiff),
          JSON.stringify(input.payload),
          prevHash,
          entryHash
        );

      this.db
        .prepare(
          `INSERT INTO ledger_heads (workspace_id, last_seq, last_entry_hash, updated_at_iso)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(workspace_id) DO UPDATE SET
             last_seq = excluded.last_seq,
             last_entry_hash = excluded.last_entry_hash,
             updated_at_iso = excluded.updated_at_iso`
        )
        .run(input.workspaceId, seq, entryHash, input.timestampIso);

      if (outboxEvent) {
        this.db
          .prepare(
            `INSERT INTO outbox_events (
              event_id, workspace_id, run_id, invoice_id, event_type,
              action_digest, payload_hash, created_at_iso, dispatched
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            outboxEvent.eventId,
            input.workspaceId,
            outboxEvent.runId,
            outboxEvent.invoiceId,
            outboxEvent.eventType,
            outboxEvent.actionDigest,
            outboxEvent.payloadHash,
            outboxEvent.createdAtIso,
            outboxEvent.dispatched ? 1 : 0
          );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { ...base, entryHash };
  }

  async createCheckpoint(
    workspaceId: string,
    createdAtIso = new Date().toISOString()
  ): Promise<SignedCheckpoint> {
    const head = this.getHead(workspaceId);
    if (head.lastSeq === 0) {
      throw new Error('Cannot create checkpoint on empty ledger.');
    }
    const cp = await signLedgerCheckpoint({
      workspaceId,
      seq: head.lastSeq,
      entryHash: head.lastEntryHash,
      createdAtIso,
      secret: this.checkpointSecret
    });

    this.db
      .prepare(
        `INSERT INTO ledger_checkpoints (workspace_id, seq, entry_hash, created_at_iso, hmac_signature)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(cp.workspaceId, cp.seq, cp.entryHash, cp.createdAtIso, cp.hmacSignature);

    return cp;
  }

  listEntries(workspaceId: string): LedgerEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM audit_ledger WHERE workspace_id = ? ORDER BY seq ASC`)
      .all(workspaceId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      workspaceId: String(r.workspace_id),
      seq: Number(r.seq),
      entryId: String(r.entry_id),
      timestampIso: String(r.timestamp_iso),
      actorId: String(r.actor_id),
      invoiceId: String(r.invoice_id),
      action: String(r.action) as LedgerEntry['action'],
      rolloutStage: String(r.rollout_stage) as LedgerEntry['rolloutStage'],
      policyVersionHash: String(r.policy_version_hash),
      actionDigest: String(r.action_digest),
      fieldDiff: JSON.parse(String(r.field_diff_json)),
      payload: JSON.parse(String(r.payload_json)),
      prevHash: String(r.prev_hash),
      entryHash: String(r.entry_hash)
    }));
  }

  listCheckpoints(workspaceId: string): SignedCheckpoint[] {
    const rows = this.db
      .prepare(`SELECT * FROM ledger_checkpoints WHERE workspace_id = ? ORDER BY id ASC`)
      .all(workspaceId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      workspaceId: String(r.workspace_id),
      seq: Number(r.seq),
      entryHash: String(r.entry_hash),
      createdAtIso: String(r.created_at_iso),
      hmacSignature: String(r.hmac_signature)
    }));
  }

  async verifyChain(workspaceId: string): Promise<LedgerVerificationResult> {
    const entries = this.listEntries(workspaceId);
    const checkpoints = this.listCheckpoints(workspaceId);
    return verifyLedgerChain({
      entries,
      checkpoints,
      checkpointSecret: this.checkpointSecret
    });
  }

  close(): void {
    this.db.close();
  }
}
