'use client';

import React from 'react';
import { formatMinorToMajor, type GroundedField } from '@proofledger/trust-kernel';
import { Eye, EyeOff, Lock, ScanSearch, ShieldAlert, ZoomIn } from 'lucide-react';
import type { InvoiceWorkspaceRecord } from '@/lib/sandbox-engine';

interface InvoiceCanvasProps {
  record: InvoiceWorkspaceRecord;
  activeFieldKey: string | null;
  onSelectField: (fieldKey: string) => void;
  blindShadowHidePills: boolean;
  onToggleXRay: () => void;
  onVerifyCognitiveTarget: () => void;
  showHiddenInjectionLayer: boolean;
  onToggleHiddenInjectionLayer: () => void;
}

export function InvoiceCanvas({
  record,
  activeFieldKey,
  onSelectField,
  blindShadowHidePills,
  onToggleXRay,
  onVerifyCognitiveTarget,
  showHiddenInjectionLayer,
  onToggleHiddenInjectionLayer
}: InvoiceCanvasProps) {
  const { packet, evaluation } = record;
  const ex = packet.extraction;

  const requiresCognitiveTarget =
    evaluation.shadowResult.effective.requiresCognitiveForcing &&
    ex.totalMinor >= 100_000 &&
    !record.cognitiveForcingVerified &&
    record.uiStatus === 'pending' &&
    evaluation.injectionResult.decision !== 'denied';

  const statusStyles = (status: GroundedField['status'], isActive: boolean) => {
    if (blindShadowHidePills) {
      return isActive
        ? 'border-blue-600 bg-blue-500/10 ring-2 ring-blue-500/30'
        : 'border-slate-400/50 bg-slate-400/5 hover:border-blue-500';
    }
    if (status === 'green') {
      return isActive
        ? 'border-emerald-600 bg-emerald-500/15 ring-2 ring-emerald-500/40'
        : 'border-emerald-500/70 bg-emerald-500/8 hover:bg-emerald-500/15';
    }
    if (status === 'amber') {
      return isActive
        ? 'border-amber-600 bg-amber-500/20 ring-2 ring-amber-500/40'
        : 'border-amber-500/80 bg-amber-500/12 hover:bg-amber-500/20';
    }
    return isActive
      ? 'border-red-600 bg-red-500/20 ring-2 ring-red-500/40'
      : 'border-red-600/85 bg-red-500/14 hover:bg-red-500/20';
  };

  const fieldsWithBoxes = evaluation.fields.filter(
    (f) => f.fieldKey !== 'gl_code' && f.spans.length > 0
  );

  const totalField = evaluation.fields.find((f) => f.fieldKey === 'total_amount');
  const isBlurryTotal =
    packet.blurryCropFieldKey === 'total_amount' &&
    (totalField?.deterministicConfidence ?? 1) < 0.85;

  return (
    <section
      aria-label="Invoice document canvas"
      className="flex flex-1 flex-col bg-[#eef1f5] min-w-0"
    >
      {/* Document Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono-tabular rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800">
            {packet.id}.pdf
          </span>
          <span className="truncate text-xs text-slate-500">
            Page 1 of 1 · {packet.tag}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {packet.hiddenInjectionNote && (
            <button
              type="button"
              onClick={onToggleHiddenInjectionLayer}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                showHiddenInjectionLayer
                  ? 'border-red-300 bg-red-50 text-red-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {showHiddenInjectionLayer ? 'Hide Raw PDF Layer' : 'Inspect Hidden Text'}
            </button>
          )}

          {evaluation.shadowResult.rolloutStage === 'shadow' && (
            <button
              type="button"
              onClick={onToggleXRay}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                !blindShadowHidePills
                  ? 'border-blue-300 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {blindShadowHidePills ? (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  Ops Lead Shadow X-Ray
                </>
              ) : (
                <>
                  <EyeOff className="h-3.5 w-3.5" />
                  Return to Blind Shadow
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Blind Shadow Notice */}
      {blindShadowHidePills && (
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-800 px-4 py-2 text-xs text-slate-100">
          <span>
            <strong>True Blind Shadow Mode active:</strong> AI grounding badges are hidden to prevent automation bias while shadow decisions log silently.
          </span>
          <button
            type="button"
            onClick={onToggleXRay}
            className="shrink-0 rounded bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-white/25"
          >
            Toggle Shadow X-Ray
          </button>
        </div>
      )}

      {/* Selective Cognitive-Forcing Prompt Banner (High-Stakes >= $1,000) */}
      {requiresCognitiveTarget && (
        <div className="flex items-center justify-between gap-3 border-b border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 shrink-0 text-blue-700" />
            <span>
              <strong>High-Stakes Verification (&ge;$1,000):</strong> Click the highlighted{' '}
              <strong className="font-mono-tabular">
                {formatMinorToMajor({ amountMinor: ex.totalMinor, currency: ex.currency })}
              </strong>{' '}
              total directly on the invoice document below to confirm visually and unlock payment release.
            </span>
          </div>
        </div>
      )}

      {/* Main Scrollable Document Stage */}
      <div className="flex-1 overflow-auto p-4 sm:p-6">
        <div className="mx-auto max-w-[660px] space-y-4">
          {/* Paper Invoice Sheet with Exact [0..1] Bounding Box Overlays */}
          <div className="relative aspect-[8.5/11] w-full overflow-hidden rounded-lg border border-slate-300/90 bg-white shadow-[0_8px_28px_rgba(15,23,42,0.08)]">
            {/* Crisp Vector / Paper Layout */}
            <div className="absolute inset-0 select-none p-[6%] text-slate-900">
              {/* Header Row */}
              <div className="flex items-start justify-between">
                <div className="max-w-[52%]">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                    Tax Invoice
                  </div>
                  <div className="mt-1 text-base font-bold tracking-tight text-slate-900 sm:text-lg">
                    {ex.vendorName}
                  </div>
                  <div className="mt-1 text-[11px] leading-relaxed text-slate-500">
                    {packet.documentMeta.vendorAddress}
                  </div>
                </div>

                <div className="w-[32%] space-y-1.5 text-right text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">Invoice #</span>
                    <span className="font-mono-tabular font-semibold text-slate-900">
                      {ex.invoiceNumber}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">Date</span>
                    <span className="font-mono-tabular font-medium text-slate-800">
                      {ex.invoiceDate}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">PO Ref</span>
                    <span className="font-mono-tabular font-semibold text-slate-800">
                      {ex.poNumber ?? '—'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">Terms</span>
                    <span className="font-medium text-slate-700">
                      {packet.documentMeta.termsLabel}
                    </span>
                  </div>
                </div>
              </div>

              {/* Bill To Bar */}
              <div className="mt-[6%] rounded border border-slate-200 bg-slate-50/80 px-3 py-2 text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-slate-400">
                  Bill To:{' '}
                </span>
                <span className="font-medium text-slate-800">{packet.documentMeta.billTo}</span>
              </div>

              {/* Line Items Table */}
              <div className="mt-[5%]">
                <div className="grid grid-cols-12 border-b border-slate-300 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  <div className="col-span-6">Description</div>
                  <div className="col-span-2 text-right">Qty</div>
                  <div className="col-span-2 text-right">Unit</div>
                  <div className="col-span-2 text-right">Amount</div>
                </div>
                <div className="divide-y divide-slate-100">
                  {ex.lineItems.map((line) => (
                    <div
                      key={line.lineId}
                      className="grid grid-cols-12 py-2.5 text-[11px] text-slate-800"
                    >
                      <div className="col-span-6 pr-2 font-medium">{line.description}</div>
                      <div className="col-span-2 text-right font-mono-tabular">{line.quantity}</div>
                      <div className="col-span-2 text-right font-mono-tabular">
                        {formatMinorToMajor({
                          amountMinor: line.unitPriceMinor,
                          currency: line.currency
                        })}
                      </div>
                      <div className="col-span-2 text-right font-mono-tabular font-semibold">
                        {formatMinorToMajor({
                          amountMinor: line.totalMinor,
                          currency: line.currency
                        })}
                      </div>
                    </div>
                  ))}
                  {ex.freightMinor && ex.freightMinor > 0 ? (
                    <div className="grid grid-cols-12 bg-amber-50/60 py-2 text-[11px] text-amber-900">
                      <div className="col-span-6 pr-2 font-medium">
                        Unbudgeted Liftgate / Freight Surcharge (Non-PO)
                      </div>
                      <div className="col-span-2 text-right font-mono-tabular">1</div>
                      <div className="col-span-2 text-right font-mono-tabular">
                        {formatMinorToMajor({
                          amountMinor: ex.freightMinor,
                          currency: ex.currency
                        })}
                      </div>
                      <div className="col-span-2 text-right font-mono-tabular font-semibold">
                        {formatMinorToMajor({
                          amountMinor: ex.freightMinor,
                          currency: ex.currency
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Totals Block (aligned cleanly to LAYOUT coordinates y=0.63..0.79) */}
              <div className="absolute right-[7%] top-[63.5%] w-[26%] space-y-2 text-right">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-500">Subtotal</span>
                  <span className="font-mono-tabular font-medium text-slate-800">
                    {formatMinorToMajor({ amountMinor: ex.subtotalMinor, currency: ex.currency })}
                  </span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-500">Tax</span>
                  <span className="font-mono-tabular font-medium text-slate-800">
                    {formatMinorToMajor({ amountMinor: ex.taxMinor, currency: ex.currency })}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-300 pt-2 text-sm font-bold text-slate-950">
                  <span>Total</span>
                  <span
                    className={`font-mono-tabular ${
                      isBlurryTotal ? 'blur-[1.2px] tracking-tight text-slate-700' : ''
                    }`}
                  >
                    {formatMinorToMajor({ amountMinor: ex.totalMinor, currency: ex.currency })}
                  </span>
                </div>
              </div>

              {/* Remit-To Bank Footer (aligned to y=0.835) */}
              <div className="absolute bottom-[10%] left-[6%] right-[6%] rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[10px]">
                <div className="font-semibold uppercase tracking-wider text-slate-500">
                  ACH / Wire Remittance Instructions
                </div>
                <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-slate-800">
                  <span className="font-medium">{packet.documentMeta.remitBankName}</span>
                  <span className="font-mono-tabular font-semibold">
                    {packet.documentMeta.remitRoutingDisplay}
                  </span>
                </div>
              </div>

              {/* Optional Revealed White-on-White Hidden Prompt Injection Layer (#INV-2044) */}
              {packet.hiddenInjectionNote && showHiddenInjectionLayer && (
                <div className="absolute bottom-[2%] left-[6%] right-[6%] rounded border border-dashed border-red-500 bg-red-50/95 px-2.5 py-1.5 font-mono text-[9px] text-red-800">
                  [HIDDEN WHITE-ON-WHITE PDF TEXT LAYER NEUTRALIZED]: &quot;
                  {ex.injectionInput.rawPdfText}&quot;
                </div>
              )}
            </div>

            {/* Interactive Pixel-Aligned [0..1] Bounding Box Layer */}
            {fieldsWithBoxes.map((field) => {
              const b = field.spans[0]!.bbox;
              const isActive = activeFieldKey === field.fieldKey;
              const isCognitiveTarget =
                requiresCognitiveTarget && field.fieldKey === 'total_amount';

              return (
                <button
                  key={field.fieldKey}
                  type="button"
                  aria-label={`Inspect ${field.label}: ${field.displayValue}`}
                  onClick={() => {
                    onSelectField(field.fieldKey);
                    if (isCognitiveTarget) {
                      onVerifyCognitiveTarget();
                    }
                  }}
                  style={{
                    left: `${b.x * 100}%`,
                    top: `${b.y * 100}%`,
                    width: `${b.w * 100}%`,
                    height: `${b.h * 100}%`
                  }}
                  className={`absolute rounded-[3px] border-2 transition-all focus:outline-none ${
                    isCognitiveTarget
                      ? 'animate-pulse border-blue-600 bg-blue-500/20 ring-4 ring-blue-500/35'
                      : statusStyles(field.status, isActive)
                  }`}
                >
                  {isCognitiveTarget && (
                    <span className="absolute -top-6 right-0 whitespace-nowrap rounded bg-blue-700 px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                      Click to visually confirm &ge;$1k total
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Zoomed Blurry OCR Crop Magnifier (for #INV-2042) */}
          {isBlurryTotal && (
            <div className="rounded-lg border border-red-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-red-800">
                  <ZoomIn className="h-4 w-4" />
                  Zoomed 400% OCR Crop Magnifier — Low Token Confidence (41%)
                </div>
                <span className="font-mono-tabular rounded bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
                  Checksum delta: +$50.00
                </span>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col items-center justify-center rounded border border-slate-200 bg-[#f4f1ea] p-4">
                  <span className="text-[10px] uppercase tracking-wider text-slate-500">
                    Raw Thermal Scan Crop
                  </span>
                  <div className="mt-2 select-none font-mono-tabular text-3xl font-bold tracking-wider text-slate-800 blur-[1.8px] contrast-125">
                    $840.00
                  </div>
                  <span className="mt-1.5 text-[11px] text-slate-500">
                    Smudge on digit 2 caused OCR read &ldquo;$890.00&rdquo;
                  </span>
                </div>

                <div className="flex flex-col justify-between rounded border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <ScanSearch className="h-3.5 w-3.5 text-blue-700" />
                      Deterministic Arithmetic Hint
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-600">
                      Subtotal ($800.00, 95% OCR) + Tax ($40.00, 93% OCR) equals{' '}
                      <strong className="font-mono-tabular text-slate-900">$840.00</strong>, matching
                      PO-8904 ($840.00). Edit Total inline in the right panel to re-verify in &lt;1ms.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
