'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { RolloutStage } from '@proofledger/trust-kernel';
import {
  Activity,
  FileCheck2,
  FlaskConical,
  Lock,
  PlayCircle,
  ShieldCheck
} from 'lucide-react';
import { InvoiceCanvas } from '@/components/InvoiceCanvas';
import { InvoiceQueue } from '@/components/InvoiceQueue';
import { OnboardingOverlay } from '@/components/OnboardingOverlay';
import { ReviewPanel } from '@/components/ReviewPanel';
import { RolloutConsole } from '@/components/RolloutConsole';
import { AuditLedgerView } from '@/components/AuditLedgerView';
import { TrustLabDrawer } from '@/components/TrustLabDrawer';
import { ProofLedgerSandboxEngine, type SandboxSnapshot } from '@/lib/sandbox-engine';

type MainTab = 'review' | 'rollout' | 'ledger';

export default function ProofLedgerApp() {
  const engineRef = useRef<ProofLedgerSandboxEngine | null>(null);
  const [snapshot, setSnapshot] = useState<SandboxSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<MainTab>('review');
  const [selectedId, setSelectedId] = useState<string>('INV-2041');
  const [activeFieldKey, setActiveFieldKey] = useState<string | null>('total_amount');
  const [searchQuery, setSearchQuery] = useState('');
  const [onboardingOpen, setOnboardingOpen] = useState(true);
  const [trustLabOpen, setTrustLabOpen] = useState(false);
  const [showHiddenInjectionLayer, setShowHiddenInjectionLayer] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4200);
  };

  useEffect(() => {
    const engine = new ProofLedgerSandboxEngine();
    engineRef.current = engine;
    engine.init().then((snap) => setSnapshot(snap));
  }, []);

  // Keyboard-first triage shortcuts (J / K / A / Esc)
  useEffect(() => {
    if (!snapshot) return;
    const ids = Object.keys(snapshot.records);
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setTrustLabOpen(false);
        return;
      }
      if (activeTab !== 'review' || onboardingOpen || trustLabOpen) return;
      const idx = ids.indexOf(selectedId);
      if (e.key.toLowerCase() === 'j' && idx >= 0) {
        const next = ids[(idx + 1) % ids.length]!;
        setSelectedId(next);
        setShowHiddenInjectionLayer(false);
      } else if (e.key.toLowerCase() === 'k' && idx >= 0) {
        const prev = ids[(idx - 1 + ids.length) % ids.length]!;
        setSelectedId(prev);
        setShowHiddenInjectionLayer(false);
      } else if (e.key.toLowerCase() === 'a') {
        const rec = snapshot.records[selectedId];
        if (!rec || rec.uiStatus !== 'pending') return;
        const ev = rec.evaluation;
        const ex = rec.packet.extraction;
        const isBec = !ev.threeWayResult.bankVerification.verified;
        const isInjection = ev.injectionResult.decision === 'denied';
        const isStructured = ev.threeWayResult.structuringCheck.blocked;
        const needsForcing =
          ev.shadowResult.effective.requiresCognitiveForcing &&
          ex.totalMinor >= 100_000 &&
          !rec.cognitiveForcingVerified &&
          !isInjection &&
          !isBec;
        if (isBec || isInjection || isStructured || needsForcing || !ev.threeWayResult.checksum.ok) {
          return;
        }
        const action = rec.editHistory.length > 0 ? 'edit_then_approve' : 'approve';
        engineRef.current!
          .commitAction({ invoiceId: rec.packet.id, action })
          .then(({ snapshot: snap, commitResult }) => {
            setSnapshot(snap);
            if (commitResult.httpStatus === 200) {
              flashToast(`${rec.packet.id} ${action.replace(/_/g, ' ')} committed to SHA-256 ledger`);
            } else {
              flashToast(`Blocked (${commitResult.httpStatus}): ${commitResult.message}`);
            }
          });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [snapshot, activeTab, selectedId, onboardingOpen, trustLabOpen]);

  if (!snapshot) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f7f9] text-sm text-slate-600">
        Initializing deterministic @proofledger/trust-kernel…
      </div>
    );
  }

  const recordsList = Object.values(snapshot.records);
  const currentRecord = snapshot.records[selectedId] ?? recordsList[0]!;
  const blindShadowHidePills =
    snapshot.rolloutStage === 'shadow' && !snapshot.opsLeadXRayEnabled;

  const handleSetStage = async (stage: RolloutStage) => {
    const snap = await engineRef.current!.setRolloutStage(stage);
    setSnapshot(snap);
    flashToast(`Workspace switched to ${stage.replace(/_/g, ' ')}`);
  };

  const handleToggleXRay = async () => {
    const snap = await engineRef.current!.setOpsLeadXRay(!snapshot.opsLeadXRayEnabled);
    setSnapshot(snap);
  };

  const handleEditField = async (
    fieldKey: 'total_amount' | 'subtotal' | 'tax' | 'gl_code',
    newValue: string
  ) => {
    const snap = await engineRef.current!.editFieldInline({
      invoiceId: currentRecord.packet.id,
      fieldKey,
      newValue
    });
    setSnapshot(snap);
    flashToast(`Updated ${fieldKey} — checksum & SHA-256 actionDigest recomputed`);
  };

  const handleCommit = async (action: 'approve' | 'edit_then_approve' | 'reject' | 'escalate') => {
    const { snapshot: snap, commitResult } = await engineRef.current!.commitAction({
      invoiceId: currentRecord.packet.id,
      action
    });
    setSnapshot(snap);
    if (commitResult.httpStatus === 200) {
      flashToast(`${currentRecord.packet.id} ${action.replace(/_/g, ' ')} committed to SHA-256 ledger`);
    } else {
      flashToast(`Blocked (${commitResult.httpStatus}): ${commitResult.message}`);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#f6f7f9] text-slate-900">
      {/* Top Navigation */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-slate-900">ProofLedger AP</div>
              <div className="text-[10px] font-medium text-slate-500">
                Evidence-First AI Vendor Invoice Copilot
              </div>
            </div>
          </div>

          <nav aria-label="Primary workspace views" className="ml-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('review')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'review'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              Review Queue ({recordsList.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('rollout')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'rollout'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Rollout &amp; Trust Console
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'ledger'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              Audit Ledger ({snapshot.ledgerEntries.length})
              {!snapshot.ledgerVerification.valid && (
                <span className="ml-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] text-white">
                  TAMPER
                </span>
              )}
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 sm:inline-block">
            Stage: <strong className="capitalize">{snapshot.rolloutStage.replace(/_/g, ' ')}</strong>
          </span>
          <button
            type="button"
            onClick={() => setOnboardingOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <PlayCircle className="h-3.5 w-3.5" />
            Day-1 Setup (&lt;2m)
          </button>
          <button
            type="button"
            onClick={() => setTrustLabOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Trust Lab
          </button>
        </div>
      </header>

      {/* Live Toast */}
      {toast && (
        <div
          role="status"
          className="border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-center text-xs font-medium text-emerald-900"
        >
          {toast}
        </div>
      )}

      {/* Main Content */}
      {activeTab === 'review' && (
        <main className="flex flex-1 flex-col lg:flex-row lg:overflow-hidden">
          <InvoiceQueue
            records={recordsList}
            selectedId={currentRecord.packet.id}
            onSelect={(id) => {
              setSelectedId(id);
              setShowHiddenInjectionLayer(false);
            }}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            blindShadowHidePills={blindShadowHidePills}
          />
          <InvoiceCanvas
            record={currentRecord}
            activeFieldKey={activeFieldKey}
            onSelectField={setActiveFieldKey}
            blindShadowHidePills={blindShadowHidePills}
            onToggleXRay={handleToggleXRay}
            onVerifyCognitiveTarget={async () => {
              const snap = await engineRef.current!.markCognitiveForcingVerified(
                currentRecord.packet.id
              );
              setSnapshot(snap);
              flashToast('Cognitive forcing verified — Approve unlocked');
            }}
            showHiddenInjectionLayer={showHiddenInjectionLayer}
            onToggleHiddenInjectionLayer={() => setShowHiddenInjectionLayer((v) => !v)}
          />
          <ReviewPanel
            record={currentRecord}
            activeFieldKey={activeFieldKey}
            onSelectField={setActiveFieldKey}
            blindShadowHidePills={blindShadowHidePills}
            distilledRules={snapshot.distilledRules}
            onEditField={handleEditField}
            onCommit={handleCommit}
            onAcknowledgeInjection={async () => {
              const snap = await engineRef.current!.acknowledgeInjection(currentRecord.packet.id);
              setSnapshot(snap);
              flashToast('Hidden PDF injection quarantined — inspect rasterized total');
            }}
            onPromoteOrRollbackRule={async (ruleId, status) => {
              const snap = await engineRef.current!.promoteOrRollbackRule(ruleId, status);
              setSnapshot(snap);
              flashToast(`GL Rule ${status === 'active' ? 'promoted' : 'rolled back'}`);
            }}
          />
        </main>
      )}

      {activeTab === 'rollout' && (
        <main className="flex-1 overflow-y-auto">
          <RolloutConsole
            snapshot={snapshot}
            onSetRolloutStage={handleSetStage}
            onToggleXRay={handleToggleXRay}
          />
        </main>
      )}

      {activeTab === 'ledger' && (
        <main className="flex-1 overflow-y-auto">
          <AuditLedgerView
            snapshot={snapshot}
            onSimulateTamper={async () => {
              const snap = await engineRef.current!.simulateLedgerOneBitTamper();
              setSnapshot(snap);
              flashToast('1-bit tamper injected — SHA-256 chain verifier caught it immediately');
            }}
            onResetSandbox={async () => {
              const snap = await engineRef.current!.reset();
              setSnapshot(snap);
              flashToast('Sandbox reset to clean verified state');
            }}
          />
        </main>
      )}

      <OnboardingOverlay
        open={onboardingOpen}
        onComplete={async (invId) => {
          const snap = await engineRef.current!.completeOnboarding();
          setSnapshot(snap);
          setSelectedId(invId);
          setOnboardingOpen(false);
          setActiveTab('review');
          flashToast(`Day-1 verification ready on ${invId} in under 2 minutes`);
        }}
        onDismiss={() => setOnboardingOpen(false)}
      />

      <TrustLabDrawer
        open={trustLabOpen}
        onClose={() => setTrustLabOpen(false)}
        selectedInvoiceId={currentRecord.packet.id}
        onSimulate409Drift={async () => {
          const { snapshot: snap } = await engineRef.current!.simulateMidFlight409Drift(
            currentRecord.packet.id
          );
          setSnapshot(snap);
          setTrustLabOpen(false);
          setActiveTab('review');
          flashToast('409 STALE_AUTHORIZATION triggered — inspect diff in Review Panel');
        }}
        onSimulateTamper={async () => {
          const snap = await engineRef.current!.simulateLedgerOneBitTamper();
          setSnapshot(snap);
          setTrustLabOpen(false);
          setActiveTab('ledger');
          flashToast('1-bit ledger tamper injected — inspect Audit Ledger');
        }}
        onSimulateSplitStructuring={async () => {
          const snap = await engineRef.current!.simulateSplitInvoiceStructuring();
          setSnapshot(snap);
          setSelectedId('INV-2041');
          setTrustLabOpen(false);
          setActiveTab('review');
          flashToast('Rolling 24h split-invoice structuring ($2,600 > $2,500) blocked on #INV-2041');
        }}
        onSimulateSilentError={async () => {
          const snap = await engineRef.current!.simulateVendorSilentError('vnd_northstar');
          setSnapshot(snap);
          setTrustLabOpen(false);
          setActiveTab('rollout');
          flashToast('Silent error >$100 injected — Circuit Breaker tripped & E-Process halted');
        }}
        onTriggerGlDistillation={async () => {
          const snap = await engineRef.current!.triggerDemoGlRuleDistillation();
          setSnapshot(snap);
          setSelectedId('INV-2041');
          setTrustLabOpen(false);
          setActiveTab('review');
          flashToast('Tier 1B GL rule (5120 -> 5125) proposed on #INV-2041');
        }}
        onResetSandbox={async () => {
          const snap = await engineRef.current!.reset();
          setSnapshot(snap);
          setTrustLabOpen(false);
          setSelectedId('INV-2041');
          flashToast('Sandbox restored to clean verified state');
        }}
      />
    </div>
  );
}
