'use client';

import React, { useState } from 'react';
import {
  AlertOctagon,
  FlaskConical,
  KeyRound,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
  Zap
} from 'lucide-react';
import { runByokLiveExtraction } from '@/lib/sandbox-engine';

interface TrustLabDrawerProps {
  open: boolean;
  onClose: () => void;
  selectedInvoiceId: string;
  onSimulate409Drift: () => Promise<void>;
  onSimulateTamper: () => Promise<void>;
  onSimulateSplitStructuring: () => Promise<void>;
  onSimulateSilentError: () => Promise<void>;
  onTriggerGlDistillation: () => Promise<void>;
  onResetSandbox: () => Promise<void>;
}

export function TrustLabDrawer({
  open,
  onClose,
  selectedInvoiceId,
  onSimulate409Drift,
  onSimulateTamper,
  onSimulateSplitStructuring,
  onSimulateSilentError,
  onTriggerGlDistillation,
  onResetSandbox
}: TrustLabDrawerProps) {
  const [provider, setProvider] = useState<'gemini' | 'openai'>('gemini');
  const [apiKey, setApiKey] = useState('');
  const [sampleText, setSampleText] = useState(
    'Invoice #INV-9001 from Acme Cloud Inc. PO-5520. Subtotal $400.00, Tax $32.00, Total $432.00. Remit to bank ending 4821.'
  );
  const [byokOutput, setByokOutput] = useState<string | null>(null);
  const [runningByok, setRunningByok] = useState(false);

  if (!open) return null;

  const runLiveTest = async () => {
    if (!apiKey.trim()) return;
    setRunningByok(true);
    setByokOutput(null);
    try {
      const res = await runByokLiveExtraction({
        provider,
        apiKey: apiKey.trim(),
        invoiceText: sampleText,
        timeoutMs: 8000
      });
      setByokOutput(JSON.stringify(res, null, 2));
    } finally {
      setRunningByok(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-label="Trust Lab Evaluator Drawer"
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-slate-900" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Trust Lab &amp; Chaos Drawer</h2>
              <p className="text-[11px] text-slate-500">
                Adversarial evaluator controls · Kept outside daily ops cockpit
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Trust Lab"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="space-y-2">
            <h3 className="font-semibold uppercase tracking-wider text-slate-500">
              1-Click Adversarial Simulators
            </h3>

            <button
              type="button"
              onClick={onSimulate409Drift}
              className="flex w-full items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-left hover:border-red-300 hover:bg-red-50/40"
            >
              <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <div className="font-semibold text-slate-900">
                  Trigger Mid-Flight Drift → 409 STALE_AUTHORIZATION
                </div>
                <div className="mt-0.5 text-slate-600">
                  Mutates vendor bank hash &amp; PO behind {selectedInvoiceId} and proves CAS rejects stale commit.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onSimulateSplitStructuring}
              className="flex w-full items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-left hover:border-amber-300 hover:bg-amber-50/40"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <div className="font-semibold text-slate-900">
                  Inject Split-Invoice Structuring ($980 + $980 + $640)
                </div>
                <div className="mt-0.5 text-slate-600">
                  Tests rolling 24h $2,500 vendor anti-structuring guard on #INV-2041.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onSimulateSilentError}
              className="flex w-full items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-left hover:border-red-300 hover:bg-red-50/40"
            >
              <Zap className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <div className="font-semibold text-slate-900">
                  Trip Instant Circuit Breaker (1 Silent Error &gt;$100)
                </div>
                <div className="mt-0.5 text-slate-600">
                  Demotes Northstar out of micro-graduation for 10 clean invoices &amp; flips E-Process to KILL.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onSimulateTamper}
              className="flex w-full items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-left hover:border-red-300 hover:bg-red-50/40"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <div className="font-semibold text-slate-900">Simulate 1-Bit Ledger Tamper</div>
                <div className="mt-0.5 text-slate-600">
                  Mutates historical entry #2 and runs verifyLedgerChain() in the Audit tab.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onTriggerGlDistillation}
              className="flex w-full items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-left hover:border-indigo-300 hover:bg-indigo-50/40"
            >
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700" />
              <div>
                <div className="font-semibold text-slate-900">
                  Trigger Tier 1B GL Rule Distillation (&gt;=2 Edits)
                </div>
                <div className="mt-0.5 text-slate-600">
                  Proposes GL 5120 → 5125 rule for Northstar with explicit Promote / Rollback buttons.
                </div>
              </div>
            </button>
          </div>

          {/* Optional BYOK Live Extraction (8s AbortController) */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <KeyRound className="h-3.5 w-3.5" />
              Optional Live Extraction (BYOK · 8s AbortController)
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Never required — default sandbox runs 100% locally. Keys stay in browser memory only.
            </p>
            <div className="mt-2.5 flex gap-2">
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as 'gemini' | 'openai')}
                className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="gemini">Gemini 2.0 Flash</option>
                <option value="openai">OpenAI gpt-4o-mini</option>
              </select>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Paste API key (optional)"
                className="flex-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </div>
            <textarea
              rows={3}
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              className="mt-2 w-full rounded border border-slate-300 bg-white p-2 font-mono text-[11px]"
            />
            <button
              type="button"
              disabled={!apiKey.trim() || runningByok}
              onClick={runLiveTest}
              className="mt-2 w-full rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              {runningByok ? 'Extracting (8s SLA timeout)...' : 'Run Live Extraction'}
            </button>
            {byokOutput && (
              <pre className="mt-2 max-h-40 overflow-auto rounded bg-slate-900 p-2 text-[10px] text-emerald-300">
                {byokOutput}
              </pre>
            )}
          </div>
        </div>

        <div className="border-t border-slate-200 p-4">
          <button
            type="button"
            onClick={onResetSandbox}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Full Sandbox to Clean Baseline
          </button>
        </div>
      </div>
    </div>
  );
}
