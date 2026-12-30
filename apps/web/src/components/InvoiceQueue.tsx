'use client';

import React from 'react';
import { formatMinorToMajor } from '@proofledger/trust-kernel';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Search,
  ShieldAlert,
  Sparkles
} from 'lucide-react';
import type { InvoiceWorkspaceRecord } from '@/lib/sandbox-engine';

interface InvoiceQueueProps {
  records: InvoiceWorkspaceRecord[];
  selectedId: string;
  onSelect: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  blindShadowHidePills: boolean;
}

export function InvoiceQueue({
  records,
  selectedId,
  onSelect,
  searchQuery,
  onSearchChange,
  blindShadowHidePills
}: InvoiceQueueProps) {
  const filtered = records.filter((r) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      r.packet.id.toLowerCase().includes(q) ||
      r.packet.shortTitle.toLowerCase().includes(q) ||
      r.packet.tag.toLowerCase().includes(q)
    );
  });

  const pendingCount = records.filter((r) => r.uiStatus === 'pending').length;

  return (
    <aside
      aria-label="Invoice review queue"
      className="flex flex-col border-r border-slate-200 bg-white lg:w-[296px] lg:shrink-0"
    >
      <div className="border-b border-slate-200 px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              AP Queue
            </h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
              {pendingCount} open
            </span>
          </div>
          <span className="font-mono-tabular text-[11px] text-slate-400">J / K</span>
        </div>

        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter vendor or ID..."
            aria-label="Filter invoices"
            className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
        {filtered.map((rec) => {
          const isSelected = rec.packet.id === selectedId;
          const decision = rec.evaluation.shadowResult.effective.type;
          const isBec = !rec.evaluation.threeWayResult.bankVerification.verified;
          const isInjection = rec.evaluation.injectionResult.decision === 'denied';
          const isStructured = rec.evaluation.threeWayResult.structuringCheck.blocked;

          let badgeLabel = 'Needs review';
          let badgeClass = 'bg-amber-50 text-amber-800 border-amber-200';
          let Icon = AlertTriangle;

          if (rec.uiStatus === 'approved' || rec.uiStatus === 'auto_approved') {
            badgeLabel = rec.uiStatus === 'auto_approved' ? 'Auto-approved' : 'Approved';
            badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
            Icon = CheckCircle2;
          } else if (rec.uiStatus === 'rejected') {
            badgeLabel = 'Rejected';
            badgeClass = 'bg-slate-100 text-slate-700 border-slate-200';
            Icon = AlertOctagon;
          } else if (rec.uiStatus === 'escalated') {
            badgeLabel = 'Escalated CFO';
            badgeClass = 'bg-red-50 text-red-800 border-red-200';
            Icon = ShieldAlert;
          } else if (blindShadowHidePills) {
            badgeLabel = 'Blind review';
            badgeClass = 'bg-slate-100 text-slate-600 border-slate-200';
            Icon = FileText;
          } else if (isBec || isStructured || decision === 'escalate-cfo') {
            badgeLabel = isBec ? 'BEC Bank Block' : 'CFO Block';
            badgeClass = 'bg-red-50 text-red-800 border-red-200';
            Icon = ShieldAlert;
          } else if (isInjection || decision === 'denied') {
            badgeLabel = 'Injection Blocked';
            badgeClass = 'bg-red-50 text-red-800 border-red-200';
            Icon = AlertOctagon;
          } else if (rec.packet.timedOutFallback) {
            badgeLabel = 'OCR Fallback';
            badgeClass = 'bg-amber-50 text-amber-800 border-amber-200';
            Icon = Clock;
          } else if (rec.evaluation.attentionCount === 0 && rec.packet.extraction.totalMinor < 100_000) {
            badgeLabel = 'Ready · 0 flags';
            badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
            Icon = Sparkles;
          }

          return (
            <button
              key={rec.packet.id}
              type="button"
              onClick={() => onSelect(rec.packet.id)}
              className={`group flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors ${
                isSelected
                  ? 'border-l-[3px] border-l-blue-700 bg-blue-50/50 pl-[13px]'
                  : 'hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tabular text-xs font-semibold text-slate-900">
                  #{rec.packet.id}
                </span>
                <span className="font-mono-tabular text-xs font-semibold text-slate-900">
                  {formatMinorToMajor({
                    amountMinor: rec.packet.extraction.totalMinor,
                    currency: rec.packet.extraction.currency
                  })}
                </span>
              </div>

              <div className="truncate text-xs font-medium text-slate-700">
                {rec.packet.shortTitle}
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${badgeClass}`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  {badgeLabel}
                </span>
                {!blindShadowHidePills && rec.uiStatus === 'pending' && (
                  <span className="text-[10px] text-slate-500">
                    {rec.evaluation.attentionCount === 0
                      ? '9/9 green'
                      : `${rec.evaluation.attentionCount} need eyes`}
                  </span>
                )}
              </div>
            </button>
          );
        })}

        {filtered.length === 0 && (
          <div className="p-6 text-center text-xs text-slate-500">
            No invoices match &ldquo;{searchQuery}&rdquo;.
          </div>
        )}
      </div>
    </aside>
  );
}
