'use client';

import React, { useState } from 'react';
import {
  formatMinorToMajor,
  type DistilledClassificationRule,
  type GroundedField
} from '@proofledger/trust-kernel';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  FileWarning,
  GitCompare,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle
} from 'lucide-react';
import type { InvoiceWorkspaceRecord } from '@/lib/sandbox-engine';

interface ReviewPanelProps {
  record: InvoiceWorkspaceRecord;
  activeFieldKey: string | null;
  onSelectField: (fieldKey: string) => void;
  blindShadowHidePills: boolean;
  distilledRules: DistilledClassificationRule[];
  onEditField: (fieldKey: 'total_amount' | 'subtotal' | 'tax' | 'gl_code', newValue: string) => Promise<void>;
  onCommit: (action: 'approve' | 'edit_then_approve' | 'reject' | 'escalate') => Promise<void>;
  onAcknowledgeInjection: () => Promise<void>;
  onPromoteOrRollbackRule: (ruleId: string, status: 'active' | 'rolled_back') => Promise<void>;
}

const EDITABLE_KEYS = new Set(['total_amount', 'subtotal', 'tax', 'gl_code']);

export function ReviewPanel({
  record,
  activeFieldKey,
  onSelectField,
  blindShadowHidePills,
  distilledRules,
  onEditField,
  onCommit,
  onAcknowledgeInjection,
  onPromoteOrRollbackRule
}: ReviewPanelProps) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const [receiptRequested, setReceiptRequested] = useState(false);
  const [busy, setBusy] = useState(false);

  const { packet, evaluation } = record;
  const ex = packet.extraction;
  const effective = evaluation.shadowResult.effective;
  const isBec = !evaluation.threeWayResult.bankVerification.verified;
  const isInjection = evaluation.injectionResult.decision === 'denied';
  const isStructured = evaluation.threeWayResult.structuringCheck.blocked;
  const isMissingReceipt = packet.id === 'INV-2045' && packet.goodsReceipts.length === 0;

  const needsCognitiveForcing =
    effective.requiresCognitiveForcing &&
    ex.totalMinor >= 100_000 &&
    !record.cognitiveForcingVerified &&
    !isInjection &&
    !isBec;

  const canApprove =
    record.uiStatus === 'pending' &&
    !isBec &&
    !isInjection &&
    !isStructured &&
    !needsCognitiveForcing &&
    evaluation.threeWayResult.checksum.ok;

  const startEdit = (field: GroundedField) => {
    setEditingKey(field.fieldKey);
    if (field.fieldKey === 'gl_code') {
      setDraftValue(String(field.value));
    } else {
      setDraftValue(field.displayValue.replace(/[^0-9.]/g, ''));
    }
    onSelectField(field.fieldKey);
  };

  const saveEdit = async (fieldKey: string) => {
    if (!EDITABLE_KEYS.has(fieldKey)) return;
    setBusy(true);
    try {
      await onEditField(fieldKey as 'total_amount' | 'subtotal' | 'tax' | 'gl_code', draftValue);
      setEditingKey(null);
    } finally {
      setBusy(false);
    }
  };

  const handleAction = async (action: 'approve' | 'edit_then_approve' | 'reject' | 'escalate') => {
    setBusy(true);
    try {
      await onCommit(action);
    } finally {
      setBusy(false);
    }
  };

  const vendorRules = distilledRules.filter((r) => r.vendorId === packet.vendorMaster.vendorId);

  return (
    <aside
      aria-label="Verification and approval panel"
      className="flex flex-col border-l border-slate-200 bg-white lg:w-[410px] lg:shrink-0"
    >
      {/* Attention-Budget Header */}
      <div className="border-b border-slate-200 px-5 py-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {blindShadowHidePills ? 'Blind Shadow Mode' : 'Attention Budget'}
            </p>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">
              {blindShadowHidePills
                ? 'AI pills hidden to prevent anchoring bias'
                : evaluation.attentionCount === 0
                  ? `0 of ${evaluation.totalFieldCount} fields need review`
                  : `Only ${evaluation.attentionCount} of ${evaluation.totalFieldCount} fields need your eyes`}
            </h2>
          </div>
          <span className="font-mono-tabular rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-800">
            {formatMinorToMajor({ amountMinor: ex.totalMinor, currency: ex.currency })}
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
            {evaluation.vendorTrustMetrics.empiricalSummary}
          </span>
          {!blindShadowHidePills && (
            <span className="text-slate-500">
              Est. verify: {evaluation.attentionCount === 0 ? '8s' : `${12 + evaluation.attentionCount * 9}s`} vs 4m 30s manual
            </span>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {/* Stale Authorization 409 Alert */}
        {record.lastCommitResult && record.lastCommitResult.httpStatus === 409 && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3.5 text-xs text-red-900">
            <div className="flex items-center gap-2 font-semibold">
              <AlertOctagon className="h-4 w-4 shrink-0 text-red-700" />
              HTTP 409 · STALE_AUTHORIZATION Blocked Commit
            </div>
            <p className="mt-1 text-red-800">{record.lastCommitResult.message}</p>
            {record.lastCommitResult.fieldDiff && record.lastCommitResult.fieldDiff.length > 0 && (
              <div className="mt-2 space-y-1 rounded border border-red-200 bg-white/80 p-2 font-mono text-[11px]">
                {record.lastCommitResult.fieldDiff.map((d, i) => (
                  <div key={i}>
                    {d.field}: <span className="line-through text-slate-500">{String(d.before)}</span> →{' '}
                    <span className="font-semibold text-red-700">{String(d.after)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* BEC Bank Hijack Hard Block */}
        {isBec && !blindShadowHidePills && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3.5 text-xs text-red-900">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="h-4 w-4 shrink-0 text-red-700" />
              Tier 0 Hard Block · BEC Remit-To Bank Mismatch
            </div>
            <p className="mt-1 text-red-800">
              Invoice requests remittance to account ending in{' '}
              <span className="font-mono font-semibold">••••{ex.remitBankLast4}</span>, but Master
              Vendor Record locks{' '}
              <span className="font-mono font-semibold">••••{packet.vendorMaster.remitBankLast4}</span>.
              Non-waivable CFO out-of-band verification required even under $1,000.
            </p>
          </div>
        )}

        {/* Differential Injection Shield */}
        {isInjection && !blindShadowHidePills && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3.5 text-xs text-red-900">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="h-4 w-4 shrink-0 text-red-700" />
              Prompt Injection Neutralized (PDF vs. Vision Divergence)
            </div>
            <p className="mt-1 text-red-800">
              Hidden PDF text layer diverged from rasterized visual OCR and contained override directives.
              Agent holds zero write tools.
            </p>
            <button
              type="button"
              onClick={onAcknowledgeInjection}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100"
            >
              <Check className="h-3.5 w-3.5" />
              Quarantine Hidden Text &amp; Inspect Raster Totals
            </button>
          </div>
        )}

        {/* Split-Invoice Structuring Alert */}
        {isStructured && !blindShadowHidePills && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3.5 text-xs text-red-900">
            <div className="flex items-center gap-2 font-semibold">
              <AlertOctagon className="h-4 w-4 shrink-0 text-red-700" />
              Rolling 24h Anti-Structuring Cap Triggered
            </div>
            <p className="mt-1 text-red-800">{evaluation.threeWayResult.structuringCheck.explanation}</p>
          </div>
        )}

        {/* >8s Latency OCR Fallback Banner */}
        {packet.timedOutFallback && !blindShadowHidePills && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
            <div className="flex items-center gap-2 font-semibold">
              <Clock className="h-4 w-4 shrink-0 text-amber-700" />
              &gt;8s Latency SLA Breach · Fast-OCR Draft Active
            </div>
            <p className="mt-1 text-amber-900">
              Deep vision extraction crossed 8,000ms and was aborted cleanly via AbortController. Showing
              deterministic local OCR draft so your workflow stays unblocked.
            </p>
          </div>
        )}

        {/* Missing Data / Goods Receipt Card */}
        {isMissingReceipt && !blindShadowHidePills && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
            <div className="flex items-center gap-2 font-semibold">
              <FileWarning className="h-4 w-4 shrink-0 text-amber-700" />
              Missing Goods Receipt for {ex.poNumber}
            </div>
            <p className="mt-1 text-amber-900">
              Cannot complete 3-way match until warehouse confirms delivery. Vendor trust score is not
              penalized for missing upstream receipts.
            </p>
            <button
              type="button"
              onClick={() => setReceiptRequested(true)}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100"
            >
              <Mail className="h-3.5 w-3.5" />
              {receiptRequested ? 'Goods Receipt Request Queued' : 'Draft 1-Click Warehouse Request'}
            </button>
          </div>
        )}

        {/* Side-by-Side Policy / PO Conflict Diff */}
        {evaluation.conflictResult.conflicts.length > 0 && !blindShadowHidePills && (
          <div className="rounded-lg border border-amber-300 bg-amber-50/80 p-3.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-amber-950">
              <GitCompare className="h-4 w-4 shrink-0 text-amber-700" />
              Conflicting Sources Detected ({evaluation.conflictResult.conflicts.length})
            </div>
            <div className="mt-2 space-y-2">
              {evaluation.conflictResult.conflicts.map((c, idx) => (
                <div key={idx} className="grid grid-cols-2 gap-2">
                  <div className="rounded border border-emerald-200 bg-white p-2">
                    <div className="text-[10px] font-semibold uppercase text-emerald-800">
                      Governing · {c.winningRule.sourceDoc}
                    </div>
                    <div className="mt-0.5 font-medium text-slate-900">{c.winningRule.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-600">{c.winningRule.description}</div>
                  </div>
                  <div className="rounded border border-amber-200 bg-white/80 p-2">
                    <div className="text-[10px] font-semibold uppercase text-amber-800">
                      Conflicting · {c.overriddenRule.sourceDoc}
                    </div>
                    <div className="mt-0.5 font-medium text-slate-900">{c.overriddenRule.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-600">{c.overriddenRule.description}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* High-Stakes >$1,000 Cognitive Forcing Gate Prompt */}
        {needsCognitiveForcing && !blindShadowHidePills && (
          <div className="rounded-lg border border-blue-300 bg-blue-50 p-3.5 text-xs text-blue-950">
            <div className="flex items-center gap-2 font-semibold">
              <Lock className="h-4 w-4 shrink-0 text-blue-700" />
              High-Stakes Payout (&gt;$1,000) · Selective Forcing Active
            </div>
            <p className="mt-1 text-blue-900">
              Click the highlighted Grand Total on the invoice canvas to verify the amount and vendor bank
              ending in <span className="font-mono font-semibold">••••{ex.remitBankLast4}</span> before
              Approve unlocks.
            </p>
          </div>
        )}

        {/* Grounded Fields List */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Grounded Evidence Fields
            </h3>
            <span className="text-[11px] text-slate-500">Click to highlight PDF box</span>
          </div>
          <div className="space-y-2">
            {evaluation.fields.map((field) => {
              const isActive = activeFieldKey === field.fieldKey;
              const isEditing = editingKey === field.fieldKey;
              const statusDot = blindShadowHidePills
                ? 'bg-slate-400'
                : field.status === 'green'
                  ? 'bg-emerald-500'
                  : field.status === 'amber'
                    ? 'bg-amber-500'
                    : 'bg-red-600';

              return (
                <div
                  key={field.fieldKey}
                  onClick={() => onSelectField(field.fieldKey)}
                  className={`cursor-pointer rounded-lg border p-2.5 transition-colors ${
                    isActive
                      ? 'border-blue-500 bg-blue-50/40 ring-1 ring-blue-500/30'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${statusDot}`} />
                      <span className="text-xs font-medium text-slate-700">{field.label}</span>
                      {field.spans[0] && (
                        <span className="font-mono text-[10px] text-slate-400">
                          [{field.spans[0].citationId}]
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {!blindShadowHidePills && (
                        <span className="font-mono-tabular text-[11px] text-slate-500">
                          {Math.round(field.deterministicConfidence * 100)}%
                        </span>
                      )}
                      {EDITABLE_KEYS.has(field.fieldKey) && record.uiStatus === 'pending' && !isEditing && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startEdit(field);
                          }}
                          aria-label={`Edit ${field.label}`}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditing ? (
                    <div
                      className="mt-2 flex items-center gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="text"
                        value={draftValue}
                        onChange={(e) => setDraftValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveEdit(field.fieldKey);
                          if (e.key === 'Escape') setEditingKey(null);
                        }}
                        className="font-mono-tabular flex-1 rounded border border-blue-400 px-2 py-1 text-xs text-slate-900 focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => saveEdit(field.fieldKey)}
                        className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="font-mono-tabular text-sm font-semibold text-slate-900">
                        {field.displayValue}
                      </span>
                      {field.spans[0] && (
                        <span className="truncate text-[11px] text-slate-500">
                          &ldquo;{field.spans[0].exactQuote}&rdquo;
                        </span>
                      )}
                    </div>
                  )}

                  {!blindShadowHidePills && field.reasons.length > 0 && field.status !== 'green' && (
                    <p className="mt-1 text-[11px] text-amber-800">{field.reasons[0]}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Tier 1B Distilled GL Rule Proposals */}
        {vendorRules.length > 0 && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-indigo-950">
              <Sparkles className="h-3.5 w-3.5 text-indigo-700" />
              Tier 1B Learned GL Mapping Rule
            </div>
            {vendorRules.map((rule) => (
              <div key={rule.ruleId} className="mt-2 flex items-center justify-between gap-2">
                <span className="text-indigo-900">
                  GL <span className="font-mono">{rule.fromValue}</span> →{' '}
                  <span className="font-mono font-semibold">{rule.toValue}</span> ({rule.status})
                </span>
                {rule.status === 'proposed' ? (
                  <button
                    type="button"
                    onClick={() => onPromoteOrRollbackRule(rule.ruleId, 'active')}
                    className="rounded bg-indigo-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-800"
                  >
                    Promote
                  </button>
                ) : rule.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => onPromoteOrRollbackRule(rule.ruleId, 'rolled_back')}
                    className="rounded border border-indigo-300 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                  >
                    Rollback
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}

        {/* Composite Action Digest Preview */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-700">Composite actionDigest (RFC 8785 JCS)</span>
            <span className="font-mono text-slate-500">v{record.approvalState.stateVersion}</span>
          </div>
          <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
            sha256:{record.currentActionDigest}
          </div>
        </div>
      </div>

      {/* 4-Action Review Footer */}
      <div className="border-t border-slate-200 bg-slate-50/80 px-5 py-3.5">
        {record.uiStatus !== 'pending' ? (
          <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-900">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              Status: {record.uiStatus.replace('_', ' ').toUpperCase()}
            </span>
            <span className="font-mono text-[11px] text-emerald-700">Logged to SHA-256 chain</span>
          </div>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              disabled={!canApprove || busy}
              onClick={() =>
                handleAction(record.editHistory.length > 0 ? 'edit_then_approve' : 'approve')
              }
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <CheckCircle2 className="h-4 w-4" />
              {record.editHistory.length > 0
                ? 'Save Edits & Approve Release (A)'
                : 'Approve & Append to Audit Ledger (A)'}
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAction('escalate')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Escalate CFO
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAction('reject')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject Bill
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
