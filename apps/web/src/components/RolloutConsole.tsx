'use client';

import React, { useState } from 'react';
import {
  computeVendorTrustMetrics,
  formatMinorToMajor,
  type RolloutStage
} from '@proofledger/trust-kernel';
import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  Eye,
  Gauge,
  ShieldCheck,
  Sliders
} from 'lucide-react';
import type { SandboxSnapshot } from '@/lib/sandbox-engine';

interface RolloutConsoleProps {
  snapshot: SandboxSnapshot;
  onSetRolloutStage: (stage: RolloutStage) => Promise<void>;
  onToggleXRay: () => Promise<void>;
}

const STAGES: Array<{ id: RolloutStage; title: string; subtitle: string }> = [
  {
    id: 'shadow',
    title: 'Stage 1 · Blind Shadow Mode',
    subtitle: 'failClosedShadow(): effective = user-approval, zero writes, AI pills hidden'
  },
  {
    id: 'assisted_review',
    title: 'Stage 2 · Assisted Review',
    subtitle: 'Attention-budget bbox highlights, 1-click inline edits, selective >$1k forcing'
  },
  {
    id: 'selective_auto_approve',
    title: 'Stage 3 · Selective Auto-Approve',
    subtitle: 'Micro-graduated vendors (<$500, n>=20, 0 errors) + adaptive 20%->5% canary'
  }
];

export function RolloutConsole({
  snapshot,
  onSetRolloutStage,
  onToggleXRay
}: RolloutConsoleProps) {
  const [replayCapDollars, setReplayCapDollars] = useState(1000);
  const gate = snapshot.rolloutGate;
  const records = Object.values(snapshot.records);

  // Counterfactual Policy Replay over stored invoice snapshots
  const replaySummary = records.reduce(
    (acc, rec) => {
      const amount = rec.packet.extraction.totalMinor;
      const isHardBlocked =
        !rec.evaluation.threeWayResult.bankVerification.verified ||
        rec.evaluation.injectionResult.decision === 'denied' ||
        rec.evaluation.threeWayResult.structuringCheck.blocked ||
        !rec.evaluation.threeWayResult.checksum.ok;
      const isClean =
        !isHardBlocked &&
        rec.evaluation.attentionCount === 0 &&
        rec.evaluation.conflictResult.conflicts.length === 0 &&
        rec.packet.goodsReceipts.length > 0;

      if (isHardBlocked) acc.blocked += 1;
      else if (isClean && amount < replayCapDollars * 100) acc.autoEligible += 1;
      else acc.humanReview += 1;
      return acc;
    },
    { autoEligible: 0, humanReview: 0, blocked: 0 }
  );

  const verdictBadge =
    gate.verdict === 'PROMOTE'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : gate.verdict === 'KILL_ROLLBACK'
        ? 'border-red-300 bg-red-50 text-red-800'
        : 'border-amber-200 bg-amber-50 text-amber-900';

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      {/* Stage Switcher */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Staged Autonomy &amp; Fail-Closed Shadow Control
            </h2>
            <p className="text-xs text-slate-500">
              Switch workspace stage live to inspect how ProofLedger AP enforces fail-closed invariants.
            </p>
          </div>
          {snapshot.rolloutStage === 'shadow' && (
            <button
              type="button"
              onClick={onToggleXRay}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100"
            >
              <Eye className="h-3.5 w-3.5" />
              {snapshot.opsLeadXRayEnabled ? 'Shadow X-Ray ON' : 'Enable Ops Lead Shadow X-Ray'}
            </button>
          )}
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {STAGES.map((st) => {
            const active = snapshot.rolloutStage === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => onSetRolloutStage(st.id)}
                className={`rounded-lg border p-4 text-left transition-all ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                    : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-300 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{st.title}</span>
                  {active && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                </div>
                <p className={`mt-1.5 text-xs ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                  {st.subtitle}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Exact Finite-Sample E-Process Ship/Hold/Kill Gate */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Anytime-Valid Sequential E-Process Gate (UCB-to-Ship · LCB-to-Kill)
            </h2>
          </div>
          <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${verdictBadge}`}>
            {gate.verdict.replace('_', ' ')}
          </span>
        </div>

        <p className="mt-2 text-xs text-slate-600">{gate.explanation}</p>

        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-medium text-slate-500">Silent Error Rate (Limit &lt;= 1.5%)</div>
            <div className="font-mono-tabular mt-1 text-xl font-bold text-slate-900">
              {(gate.silentError.empiricalRate * 100).toFixed(2)}%
            </div>
            <div className="font-mono-tabular mt-1 text-xs text-slate-600">
              95% CS: [{(gate.silentError.lcb * 100).toFixed(2)}%, {(gate.silentError.ucb * 100).toFixed(2)}%]
              · k={gate.silentError.k} / n={gate.silentError.n}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-medium text-slate-500">Substantive Override Rate (Limit &lt;= 12%)</div>
            <div className="font-mono-tabular mt-1 text-xl font-bold text-slate-900">
              {(gate.overrideRate.empiricalRate * 100).toFixed(2)}%
            </div>
            <div className="font-mono-tabular mt-1 text-xs text-slate-600">
              95% CS: [{(gate.overrideRate.lcb * 100).toFixed(2)}%, {(gate.overrideRate.ucb * 100).toFixed(2)}%]
              · k={gate.overrideRate.k} / n={gate.overrideRate.n}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-medium text-slate-500">Instant Circuit Breaker</div>
            <div className="mt-1 flex items-center gap-2 text-lg font-bold text-slate-900">
              {gate.circuitBreakerTripped ? (
                <>
                  <AlertOctagon className="h-5 w-5 text-red-600" />
                  <span className="text-red-700">TRIPPED</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-5 w-5 text-emerald-600" />
                  <span className="text-emerald-700">HEALTHY</span>
                </>
              )}
            </div>
            <div className="mt-1 text-xs text-slate-600">
              {gate.circuitBreakerTripped
                ? gate.circuitBreakerReasons[0]
                : '0 silent errors >$100 · Epoch pinned'}
            </div>
          </div>
        </div>
      </section>

      {/* Counterfactual Policy Replay */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Counterfactual Policy Replay (Simulate Before Shipping)
            </h2>
          </div>
          <span className="font-mono-tabular rounded bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-800">
            Simulated Auto-Cap: {formatMinorToMajor({ amountMinor: replayCapDollars * 100, currency: 'USD' })}
          </span>
        </div>

        <div className="mt-4 flex flex-col gap-4 md:flex-row md:items-center">
          <div className="flex-1">
            <input
              type="range"
              min={250}
              max={1500}
              step={50}
              value={replayCapDollars}
              onChange={(e) => setReplayCapDollars(Number(e.target.value))}
              aria-label="Simulated auto-approve dollar cap"
              className="w-full accent-slate-900"
            />
            <div className="mt-1 flex justify-between font-mono text-[11px] text-slate-500">
              <span>$250</span>
              <span>$500 (Micro-Grad)</span>
              <span>$1,000 (Tier 0 Cap)</span>
              <span>$1,500</span>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-xs md:w-80">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
              <div className="font-mono text-lg font-bold text-emerald-800">{replaySummary.autoEligible}</div>
              <div className="text-emerald-900">Auto-Eligible</div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5">
              <div className="font-mono text-lg font-bold text-amber-800">{replaySummary.humanReview}</div>
              <div className="text-amber-900">Human Review</div>
            </div>
            <div className="rounded-lg border border-red-200 bg-red-50 p-2.5">
              <div className="font-mono text-lg font-bold text-red-800">{replaySummary.blocked}</div>
              <div className="text-red-900">Tier 0 Blocked</div>
            </div>
          </div>
        </div>
      </section>

      {/* Per-Vendor Discounted Beta-Binomial Trust Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-slate-700" />
          <h2 className="text-base font-semibold text-slate-900">
            Per-Vendor Discounted Beta-Binomial Trust &amp; Adaptive Canary Holdout
          </h2>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-4 font-semibold">Vendor</th>
                <th className="py-2 pr-4 font-semibold">Posterior Trust</th>
                <th className="py-2 pr-4 font-semibold">Verified / Overrides / Silent Err</th>
                <th className="py-2 pr-4 font-semibold">Canary Holdout</th>
                <th className="py-2 font-semibold">Micro-Grad Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {Object.values(snapshot.vendorTrusts).map((v) => {
                const m = computeVendorTrustMetrics(v);
                return (
                  <tr key={v.vendorId}>
                    <td className="py-3 pr-4 font-medium text-slate-900">{v.vendorName}</td>
                    <td className="font-mono-tabular py-3 pr-4 font-semibold text-slate-800">
                      {(m.posteriorMean * 100).toFixed(1)}%
                    </td>
                    <td className="font-mono-tabular py-3 pr-4 text-slate-600">
                      {v.totalVerifiedInvoices} / {v.humanOverridesCount} /{' '}
                      <span className={v.silentErrorsCount > 0 ? 'font-bold text-red-700' : ''}>
                        {v.silentErrorsCount}
                      </span>
                    </td>
                    <td className="font-mono-tabular py-3 pr-4 text-slate-700">
                      {Math.round(m.adaptiveCanaryRate * 100)}%
                    </td>
                    <td className="py-3">
                      {m.circuitBreakerActive ? (
                        <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 font-semibold text-red-800">
                          Circuit Breaker ({v.circuitBreakerRemainingClean} clean needed)
                        </span>
                      ) : m.eligibleForMicroGraduation ? (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-800">
                          Micro-Graduated (&lt;$500)
                        </span>
                      ) : (
                        <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
                          Assisted Review
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
