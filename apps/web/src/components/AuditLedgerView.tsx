'use client';

import React from 'react';
import { AlertOctagon, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import type { SandboxSnapshot } from '@/lib/sandbox-engine';

interface AuditLedgerViewProps {
  snapshot: SandboxSnapshot;
  onSimulateTamper: () => Promise<void>;
  onResetSandbox: () => Promise<void>;
}

export function AuditLedgerView({
  snapshot,
  onSimulateTamper,
  onResetSandbox
}: AuditLedgerViewProps) {
  const { ledgerVerification, ledgerEntries, ledgerCheckpoints } = snapshot;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      {/* Verification Status Header */}
      <section
        className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5 ${
          ledgerVerification.valid
            ? 'border-emerald-200 bg-emerald-50/70'
            : 'border-red-300 bg-red-50'
        }`}
      >
        <div className="flex items-start gap-3">
          {ledgerVerification.valid ? (
            <ShieldCheck className="mt-0.5 h-6 w-6 text-emerald-700" />
          ) : (
            <AlertOctagon className="mt-0.5 h-6 w-6 text-red-700" />
          )}
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {ledgerVerification.valid
                ? 'SHA-256 Hash Chain & HMAC Checkpoints Verified Intact'
                : `TAMPER DETECTED AT SEQUENCE #${ledgerVerification.brokenAtSeq}`}
            </h2>
            <p className="mt-0.5 text-xs text-slate-700">
              {ledgerVerification.reason} · Checked {ledgerVerification.checkedEntries} entries and{' '}
              {ledgerVerification.checkedCheckpoints} signed checkpoint(s).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {ledgerVerification.valid ? (
            <button
              type="button"
              onClick={onSimulateTamper}
              className="rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-50"
            >
              Simulate 1-Bit Tamper
            </button>
          ) : (
            <button
              type="button"
              onClick={onResetSandbox}
              className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Restore Clean Sandbox
            </button>
          )}
        </div>
      </section>

      {/* Append-Only Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Immutable Audit Ledger (RFC 8785 JCS Canonical Hash Chain)
            </h3>
          </div>
          <span className="font-mono text-xs text-slate-500">
            {ledgerEntries.length} append-only records
          </span>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-semibold">Seq</th>
                <th className="py-2 pr-3 font-semibold">Action</th>
                <th className="py-2 pr-3 font-semibold">Invoice</th>
                <th className="py-2 pr-3 font-semibold">Actor</th>
                <th className="py-2 pr-3 font-semibold">Diff / Payload</th>
                <th className="py-2 font-semibold">Entry Hash (prev → curr)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[...ledgerEntries].reverse().map((e) => {
                const isBroken = !ledgerVerification.valid && ledgerVerification.brokenAtSeq === e.seq;
                return (
                  <tr key={e.seq} className={isBroken ? 'bg-red-50' : ''}>
                    <td className="font-mono-tabular py-2.5 pr-3 font-semibold text-slate-700">
                      #{e.seq}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                        {e.action}
                      </span>
                    </td>
                    <td className="font-mono py-2.5 pr-3 text-slate-800">{e.invoiceId}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{e.actorId}</td>
                    <td className="max-w-xs break-all py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                      {e.fieldDiff.length > 0
                        ? e.fieldDiff.map((d) => `${d.field}: ${d.before} -> ${d.after}`).join('; ')
                        : JSON.stringify(e.payload).slice(0, 90)}
                    </td>
                    <td className="font-mono py-2.5 text-[10px] text-slate-500">
                      {e.prevHash.slice(0, 8)} →{' '}
                      <span className={isBroken ? 'font-bold text-red-700' : 'text-slate-900'}>
                        {e.entryHash.slice(0, 14)}…
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {ledgerCheckpoints.length > 0 && (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
              Latest Signed HMAC-SHA256 Checkpoint (Seq #{ledgerCheckpoints[ledgerCheckpoints.length - 1]!.seq})
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-slate-500">
              sig: {ledgerCheckpoints[ledgerCheckpoints.length - 1]!.hmacSignature}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
