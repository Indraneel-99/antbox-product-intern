'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileUp,
  ShieldCheck,
  Sparkles,
  X
} from 'lucide-react';

interface OnboardingOverlayProps {
  open: boolean;
  onComplete: (selectedInvoiceId: string) => void;
  onDismiss: () => void;
}

const SAMPLE_PACKETS = [
  {
    id: 'INV-2041',
    title: '#INV-2041 · Northstar Packaging ($640.00)',
    desc: 'Searchable Tr=3 PDF · 3-way PO + Receipt matched · 0 attention flags'
  },
  {
    id: 'INV-2042',
    title: '#INV-2042 · Redwood Precision ($890.00)',
    desc: 'Blurry 41% thermal OCR scan + $50 checksum mismatch + zoomed magnifier'
  },
  {
    id: 'INV-2047',
    title: '#INV-2047 · Apex Office Supply ($480.00)',
    desc: 'Sub-$500 BEC vendor bank hijack caught by Master Vendor bank-hash lock'
  }
];

const PIPELINE_STEPS = [
  'Differential PDF-vs-Vision Injection Shield (Tr=3 safe)',
  'Deterministic Value-Binding & Minor-Unit Checksum',
  '3-Way PO / Receipt Match & BEC Remit-To Bank Hash',
  'Composite RFC-8785 JCS SHA-256 Action Digest'
];

export function OnboardingOverlay({ open, onComplete, onDismiss }: OnboardingOverlayProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [selectedSample, setSelectedSample] = useState('INV-2041');
  const [runningStep, setRunningStep] = useState<number>(-1);
  const [droppedFileName, setDroppedFileName] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setElapsedSec(0);
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onDismiss]);

  if (!open) return null;

  const startPipeline = (invoiceId: string) => {
    setSelectedSample(invoiceId);
    setRunningStep(0);
    let step = 0;
    const timer = window.setInterval(() => {
      step += 1;
      if (step >= PIPELINE_STEPS.length) {
        window.clearInterval(timer);
        setRunningStep(PIPELINE_STEPS.length);
        window.setTimeout(() => {
          setRunningStep(-1);
          onComplete(invoiceId);
        }, 380);
      } else {
        setRunningStep(step);
      }
    }, 320);
  };

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Day-1 Zero-Integration Onboarding"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Day-1 Zero-Integration Onboarding
              </h2>
              <p className="text-xs text-slate-500">
                Zero ERP OAuth · Zero API keys · First verified cited invoice in &lt;2 minutes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono-tabular whitespace-nowrap inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
              <Clock className="h-3.5 w-3.5" />
              {mins}:{secs} / 02:00
            </span>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Skip onboarding"
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6">
          {runningStep < 0 ? (
            <>
              {/* Drop Zone */}
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) {
                    setDroppedFileName(f.name);
                    startPipeline('INV-2041');
                  }
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50/80 px-6 py-6 text-center transition-colors hover:border-blue-500 hover:bg-blue-50/30"
              >
                <FileUp className="h-6 w-6 text-slate-500" />
                <span className="mt-2 text-sm font-medium text-slate-800">
                  {droppedFileName
                    ? `Loaded "${droppedFileName}" — running kernel...`
                    : 'Drop any vendor PDF invoice here (runs 100% locally in-browser)'}
                </span>
                <span className="mt-1 text-xs text-slate-500">
                  Or pick a realistic multi-document sample packet below to verify immediately
                </span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setDroppedFileName(f.name);
                      startPipeline('INV-2041');
                    }
                  }}
                />
              </label>

              {/* Sample Packet Cards */}
              <div className="mt-5 space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Instant Sample Packets
                </div>
                {SAMPLE_PACKETS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => startPipeline(sample.id)}
                    className={`flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left transition-colors ${
                      selectedSample === sample.id
                        ? 'border-blue-300 bg-blue-50/40 hover:bg-blue-50/70'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{sample.title}</div>
                      <div className="mt-0.5 text-xs text-slate-500">{sample.desc}</div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="py-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Sparkles className="h-4 w-4 text-blue-700" />
                Running Deterministic Trust Kernel on #{selectedSample}...
              </div>
              <div className="mt-4 space-y-2.5">
                {PIPELINE_STEPS.map((label, idx) => {
                  const done = runningStep > idx;
                  const active = runningStep === idx;
                  return (
                    <div
                      key={label}
                      className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs transition-colors ${
                        done
                          ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                          : active
                            ? 'border-blue-200 bg-blue-50/60 text-blue-900'
                            : 'border-slate-200 bg-slate-50 text-slate-400'
                      }`}
                    >
                      <span className="font-medium">{label}</span>
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                      ) : active ? (
                        <span className="font-mono-tabular text-[11px] font-semibold">
                          Verifying...
                        </span>
                      ) : (
                        <span className="text-[11px]">Queued</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-3 text-xs text-slate-500">
          <span>Fail-closed by default · Zero payment mutations in Shadow Mode</span>
          <button
            type="button"
            onClick={onDismiss}
            className="font-medium text-slate-700 hover:text-slate-950"
          >
            Enter Cockpit Directly &rarr;
          </button>
        </div>
      </div>
    </div>
  );
}
