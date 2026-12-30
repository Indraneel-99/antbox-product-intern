import { describe, expect, it } from 'vitest';
import {
  InMemoryHashChainLedger,
  verifyLedgerChain
} from '../src/index.ts';
import { SqliteImmutableLedger } from '../src/ledger/sqlite-ledger.ts';

describe('Module 7a: Isomorphic SHA-256 JCS Hash Chain & HMAC Checkpoint Tamper Detection', () => {
  it('detects 1-bit payload tampering AND full-table history rewrite via signed HMAC checkpoint', async () => {
    const secret = 'test-hmac-secret-v2';
    const ledger = new InMemoryHashChainLedger('ws_demo', secret);

    await ledger.append({
      entryId: 'e1',
      timestampIso: '2026-12-20T10:00:00Z',
      actorId: 'system',
      invoiceId: 'INV-2041',
      action: 'EVALUATED',
      rolloutStage: 'assisted_review',
      policyVersionHash: 'pol_v2',
      actionDigest: 'dig_1',
      fieldDiff: [],
      payload: { totalAmountMinor: 64_000 }
    });

    await ledger.append({
      entryId: 'e2',
      timestampIso: '2026-12-20T10:01:00Z',
      actorId: 'ap_lead',
      invoiceId: 'INV-2041',
      action: 'APPROVED',
      rolloutStage: 'assisted_review',
      policyVersionHash: 'pol_v2',
      actionDigest: 'dig_2',
      fieldDiff: [],
      payload: { totalAmountMinor: 64_000 }
    });

    const cp = await ledger.createCheckpoint('2026-12-20T10:02:00Z');
    const cleanCheck = await ledger.verify();
    expect(cleanCheck.valid).toBe(true);
    expect(cleanCheck.checkedEntries).toBe(2);
    expect(cleanCheck.checkedCheckpoints).toBe(1);

    // Attack 1: 1-bit payload mutation caught instantaneously
    ledger.simulateOneBitTamper(2);
    const bitTamperCheck = await ledger.verify();
    expect(bitTamperCheck.valid).toBe(false);
    expect(bitTamperCheck.brokenAtSeq).toBe(2);
    expect(bitTamperCheck.reason).toContain('TAMPER DETECTED');

    // Attack 2: Full-table rewrite (attacker rebuilds an entire valid hash chain from seq 1 with altered amount)
    const rewrittenLedger = new InMemoryHashChainLedger('ws_demo', secret);
    await rewrittenLedger.append({
      entryId: 'e1',
      timestampIso: '2026-12-20T10:00:00Z',
      actorId: 'system',
      invoiceId: 'INV-2041',
      action: 'EVALUATED',
      rolloutStage: 'assisted_review',
      policyVersionHash: 'pol_v2',
      actionDigest: 'dig_1',
      fieldDiff: [],
      payload: { totalAmountMinor: 999_999 } // rewritten!
    });
    await rewrittenLedger.append({
      entryId: 'e2',
      timestampIso: '2026-12-20T10:01:00Z',
      actorId: 'ap_lead',
      invoiceId: 'INV-2041',
      action: 'APPROVED',
      rolloutStage: 'assisted_review',
      policyVersionHash: 'pol_v2',
      actionDigest: 'dig_2',
      fieldDiff: [],
      payload: { totalAmountMinor: 999_999 }
    });

    const rewriteCheck = await verifyLedgerChain({
      entries: rewrittenLedger.getEntries(),
      checkpoints: [cp], // original signed checkpoint catches full rewrite!
      checkpointSecret: secret
    });
    expect(rewriteCheck.valid).toBe(false);
    expect(rewriteCheck.reason).toContain('FULL_TABLE_REWRITE_DETECTED');
  });
});

describe('Module 7b: Real Node node:sqlite (DatabaseSync) BEFORE UPDATE & BEFORE DELETE Triggers', () => {
  it('enforces database-level immutability triggers rejecting UPDATE and DELETE on audit_ledger', async () => {
    const sqliteLedger = new SqliteImmutableLedger(':memory:', 'sqlite-secret-v2');
    try {
      await sqliteLedger.appendAtomic(
        {
          workspaceId: 'ws_prod',
          entryId: 'sq_1',
          timestampIso: '2026-12-20T11:00:00Z',
          actorId: 'ap_ops',
          invoiceId: 'INV-2041',
          action: 'APPROVED',
          rolloutStage: 'assisted_review',
          policyVersionHash: 'pol_v2',
          actionDigest: 'dig_sq_1',
          fieldDiff: [],
          payload: { totalAmountMinor: 64_000 }
        },
        {
          eventId: 'outbox_sq_1',
          runId: 'run_2041',
          invoiceId: 'INV-2041',
          eventType: 'PAYMENT_RELEASED',
          actionDigest: 'dig_sq_1',
          payloadHash: 'pay_hash_1',
          createdAtIso: '2026-12-20T11:00:00Z',
          dispatched: false
        }
      );

      await sqliteLedger.createCheckpoint('ws_prod', '2026-12-20T11:01:00Z');
      const verified = await sqliteLedger.verifyChain('ws_prod');
      expect(verified.valid).toBe(true);
      expect(verified.checkedEntries).toBe(1);
      expect(verified.checkedCheckpoints).toBe(1);

      // SQLite BEFORE UPDATE trigger MUST abort any direct SQL UPDATE
      expect(() => {
        sqliteLedger.db
          .prepare(`UPDATE audit_ledger SET payload_json = '{"totalAmountMinor":1}' WHERE seq = 1`)
          .run();
      }).toThrow(/AUDIT_LEDGER_IMMUTABLE_UPDATE_FORBIDDEN/);

      // SQLite BEFORE DELETE trigger MUST abort any direct SQL DELETE
      expect(() => {
        sqliteLedger.db.prepare(`DELETE FROM audit_ledger WHERE seq = 1`).run();
      }).toThrow(/AUDIT_LEDGER_IMMUTABLE_DELETE_FORBIDDEN/);

      // Verify outbox_events row was atomically inserted
      const outboxRow = sqliteLedger.db
        .prepare(`SELECT event_id, event_type FROM outbox_events WHERE event_id = ?`)
        .get('outbox_sq_1') as { event_id: string; event_type: string } | undefined;
      expect(outboxRow?.event_type).toBe('PAYMENT_RELEASED');
    } finally {
      sqliteLedger.close();
    }
  });
});
