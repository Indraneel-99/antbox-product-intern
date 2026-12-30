import {
  AtomicApprovalCoordinator,
  computeActionDigestFromState,
  computePolicyVersionHash,
  distillTier1bRule,
  evaluateInvoiceEndToEnd,
  evaluateRolloutGate,
  InMemoryHashChainLedger,
  recordVendorOutcome,
  type ApprovalCommitResult,
  type ApprovalTargetState,
  type DistilledClassificationRule,
  type FieldDiffEntry,
  type FullInvoiceEvaluationResult,
  type HistoricalPaymentRecord,
  type LedgerEntry,
  type LedgerVerificationResult,
  type OverrideEvent,
  type PolicyConfig,
  type RolloutGateDecision,
  type RolloutObservation,
  type RolloutStage,
  type SignedCheckpoint,
  type VendorTrustState
} from '@proofledger/trust-kernel';
import {
  DEFAULT_POLICY_CONFIG,
  INITIAL_VENDOR_TRUSTS,
  SCENARIO_PACKETS,
  type ScenarioPacket
} from '../data/scenarios';

export interface InvoiceWorkspaceRecord {
  packet: ScenarioPacket;
  evaluation: FullInvoiceEvaluationResult;
  approvalState: ApprovalTargetState;
  currentActionDigest: string;
  uiStatus: 'pending' | 'approved' | 'rejected' | 'escalated' | 'auto_approved';
  lastCommitResult?: ApprovalCommitResult;
  /** Allows reviewer to acknowledge neutralized injection on #INV-2044 and inspect rasterized totals */
  injectionAcknowledged?: boolean;
  /** Tracks whether the reviewer completed 1-second selective cognitive forcing on canvas */
  cognitiveForcingVerified?: boolean;
  /** Tracks inline edits made by user during session */
  editHistory: FieldDiffEntry[];
}

export interface SandboxSnapshot {
  workspaceId: string;
  rolloutStage: RolloutStage;
  opsLeadXRayEnabled: boolean;
  onboardingCompleted: boolean;
  policyConfig: PolicyConfig;
  vendorTrusts: Record<string, VendorTrustState>;
  overrides: OverrideEvent[];
  distilledRules: DistilledClassificationRule[];
  rolloutObservations: RolloutObservation[];
  ledgerEntries: LedgerEntry[];
  ledgerCheckpoints: SignedCheckpoint[];
  ledgerVerification: LedgerVerificationResult;
  records: Record<string, InvoiceWorkspaceRecord>;
  rolloutGate: RolloutGateDecision;
  splitStructuringInjected: boolean;
}

const STORAGE_KEY = 'proofledger_ap_sandbox_v2';
const MODEL_VERSION = 'deterministic-kernel-v2.0';

function seedInitialRolloutObservations(policyVersionHash: string): RolloutObservation[] {
  // Seed 60 clean audited observations in the current epoch so the Rollout Console immediately demonstrates
  // the fixed v2 e-process (n=60, k=0 -> CONTINUE_OBSERVING with 0 false kills & 0 premature promotes!).
  return Array.from({ length: 60 }, (_, idx) => ({
    invoiceId: `HIST-${1901 + idx}`,
    vendorId: idx % 2 === 0 ? 'vnd_northstar' : 'vnd_harbor',
    amountMinor: 24_000 + (idx % 6) * 4_000,
    hadHumanOverride: idx % 19 === 0,
    hadSilentError: false,
    silentErrorAmountMinor: 0,
    epoch: { policyVersionHash, modelVersion: MODEL_VERSION }
  }));
}

export class ProofLedgerSandboxEngine {
  readonly workspaceId = 'ws_antbox_demo';
  private rolloutStage: RolloutStage = 'assisted_review';
  private opsLeadXRayEnabled = false;
  private onboardingCompleted = false;
  private policyConfig: PolicyConfig = structuredClone(DEFAULT_POLICY_CONFIG);
  private vendorTrusts: Record<string, VendorTrustState> = structuredClone(INITIAL_VENDOR_TRUSTS);
  private packets: Record<string, ScenarioPacket> = {};
  private records: Record<string, InvoiceWorkspaceRecord> = {};
  private overrides: OverrideEvent[] = [];
  private distilledRules: DistilledClassificationRule[] = [];
  private rolloutObservations: RolloutObservation[] = [];
  private coordinator = new AtomicApprovalCoordinator();
  private ledger = new InMemoryHashChainLedger(this.workspaceId);
  private splitStructuringInjected = false;

  async init(): Promise<SandboxSnapshot> {
    this.packets = Object.fromEntries(
      SCENARIO_PACKETS.map((p) => [p.id, structuredClone(p)])
    );
    const polHash = await computePolicyVersionHash(this.policyConfig);
    this.rolloutObservations = seedInitialRolloutObservations(polHash);

    // Evaluate all 7 packets via real @proofledger/trust-kernel
    for (const packet of Object.values(this.packets)) {
      await this.evaluateAndRegisterPacket(packet, true);
    }

    await this.ledger.createCheckpoint(new Date().toISOString());
    return this.getSnapshot();
  }

  async reset(): Promise<SandboxSnapshot> {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(STORAGE_KEY);
    }
    this.rolloutStage = 'assisted_review';
    this.opsLeadXRayEnabled = false;
    this.onboardingCompleted = false;
    this.policyConfig = structuredClone(DEFAULT_POLICY_CONFIG);
    this.vendorTrusts = structuredClone(INITIAL_VENDOR_TRUSTS);
    this.overrides = [];
    this.distilledRules = [];
    this.coordinator = new AtomicApprovalCoordinator();
    this.ledger = new InMemoryHashChainLedger(this.workspaceId);
    this.records = {};
    this.splitStructuringInjected = false;
    return this.init();
  }

  private async evaluateAndRegisterPacket(
    packet: ScenarioPacket,
    appendInitialLedger: boolean
  ): Promise<InvoiceWorkspaceRecord> {
    const trust =
      this.vendorTrusts[packet.vendorMaster.vendorId] ??
      structuredClone(INITIAL_VENDOR_TRUSTS.vnd_northstar!);

    const prevRecord = this.records[packet.id];
    const effectivePacket = structuredClone(packet);
    if (prevRecord?.injectionAcknowledged) {
      // Reviewer explicitly quarantined hidden PDF text layer and verified clean rasterized totals
      effectivePacket.extraction.injectionInput = {
        ...effectivePacket.extraction.injectionInput,
        pdfRenderModes: ['normal'],
        rawPdfText: `${effectivePacket.extraction.vendorName} ${effectivePacket.extraction.invoiceNumber} verified raster layer`
      };
    }

    const evaluation = await evaluateInvoiceEndToEnd({
      extraction: effectivePacket.extraction,
      vendorMaster: effectivePacket.vendorMaster,
      vendorTrust: trust,
      purchaseOrder: effectivePacket.purchaseOrder,
      goodsReceipts: effectivePacket.goodsReceipts,
      history: effectivePacket.history,
      policyConfig: this.policyConfig,
      rolloutStage: this.rolloutStage,
      opsLeadXRayEnabled: this.opsLeadXRayEnabled,
      evaluatedAtIso: '2026-12-20T14:00:00Z'
    });

    const runId = `run_${packet.id}`;
    const existingApproval = this.coordinator.getState(runId);

    const approvalState: ApprovalTargetState = existingApproval
      ? {
          ...existingApproval,
          invoiceSnapshot: {
            totalMinor: packet.extraction.totalMinor,
            subtotalMinor: packet.extraction.subtotalMinor,
            taxMinor: packet.extraction.taxMinor,
            glCode: packet.extraction.glCode,
            costCenter: packet.extraction.costCenter
          },
          policyVersionHash: evaluation.shadowResult.policyVersionHash
        }
      : {
          runId,
          invoiceId: packet.id,
          stateVersion: 1,
          leaseFencingToken: 1,
          status: 'pending_review',
          invoiceSnapshot: {
            totalMinor: packet.extraction.totalMinor,
            subtotalMinor: packet.extraction.subtotalMinor,
            taxMinor: packet.extraction.taxMinor,
            glCode: packet.extraction.glCode,
            costCenter: packet.extraction.costCenter
          },
          poSnapshot: packet.purchaseOrder
            ? {
                poNumber: packet.purchaseOrder.poNumber,
                totalAmountMinor: packet.purchaseOrder.totalAmountMinor,
                status: packet.purchaseOrder.status
              }
            : { poNumber: null },
          receiptSnapshot: {
            receiptCount: packet.goodsReceipts.length
          },
          vendorBankHash: packet.vendorMaster.remitBankHash,
          policyVersionHash: evaluation.shadowResult.policyVersionHash
        };

    if (!existingApproval) {
      this.coordinator.registerRun(approvalState);
    }

    const finalPayload = {
      totalMinor: packet.extraction.totalMinor,
      subtotalMinor: packet.extraction.subtotalMinor,
      taxMinor: packet.extraction.taxMinor,
      glCode: packet.extraction.glCode,
      costCenter: packet.extraction.costCenter
    };
    const currentActionDigest = await computeActionDigestFromState({
      state: approvalState,
      finalPayload,
      actorId: 'ap_specialist_demo'
    });

    const uiStatus: InvoiceWorkspaceRecord['uiStatus'] =
      prevRecord?.uiStatus && prevRecord.uiStatus !== 'pending'
        ? prevRecord.uiStatus
        : evaluation.shadowResult.effective.type === 'approved'
          ? 'auto_approved'
          : 'pending';

    if (appendInitialLedger) {
      await this.ledger.append({
        entryId: `init_${packet.id}`,
        timestampIso: '2026-12-20T14:00:00Z',
        actorId: 'trust-kernel',
        invoiceId: packet.id,
        action:
          this.rolloutStage === 'shadow'
            ? 'SHADOW_LOGGED'
            : uiStatus === 'auto_approved'
              ? 'AUTO_APPROVED'
              : 'EVALUATED',
        rolloutStage: this.rolloutStage,
        policyVersionHash: evaluation.shadowResult.policyVersionHash,
        actionDigest: currentActionDigest,
        fieldDiff: [],
        payload: {
          totalAmountMinor: packet.extraction.totalMinor,
          effectiveDecision: evaluation.shadowResult.effective.type,
          attentionCount: evaluation.attentionCount
        }
      });
    }

    const record: InvoiceWorkspaceRecord = {
      packet,
      evaluation,
      approvalState,
      currentActionDigest,
      uiStatus,
      lastCommitResult: prevRecord?.lastCommitResult,
      injectionAcknowledged: prevRecord?.injectionAcknowledged,
      cognitiveForcingVerified: prevRecord?.cognitiveForcingVerified,
      editHistory: prevRecord?.editHistory ?? []
    };

    this.records[packet.id] = record;
    return record;
  }

  async reevaluateAll(): Promise<SandboxSnapshot> {
    for (const packet of Object.values(this.packets)) {
      await this.evaluateAndRegisterPacket(packet, false);
    }
    return this.getSnapshot();
  }

  async setRolloutStage(stage: RolloutStage): Promise<SandboxSnapshot> {
    this.rolloutStage = stage;
    return this.reevaluateAll();
  }

  async setOpsLeadXRay(enabled: boolean): Promise<SandboxSnapshot> {
    this.opsLeadXRayEnabled = enabled;
    return this.reevaluateAll();
  }

  async completeOnboarding(): Promise<SandboxSnapshot> {
    this.onboardingCompleted = true;
    return this.getSnapshot();
  }

  async acknowledgeInjection(invoiceId: string): Promise<SandboxSnapshot> {
    const rec = this.records[invoiceId];
    if (rec) {
      rec.injectionAcknowledged = true;
      await this.evaluateAndRegisterPacket(this.packets[invoiceId]!, false);
    }
    return this.getSnapshot();
  }

  async markCognitiveForcingVerified(invoiceId: string): Promise<SandboxSnapshot> {
    const rec = this.records[invoiceId];
    if (rec) {
      rec.cognitiveForcingVerified = true;
    }
    return this.getSnapshot();
  }

  /**
   * 1-click inline edit with <1ms live deterministic math & value-binding re-verification.
   * Also tracks Tier 1B GL overrides for >=2x rule distillation!
   */
  async editFieldInline(params: {
    invoiceId: string;
    fieldKey: 'total_amount' | 'subtotal' | 'tax' | 'gl_code';
    newValue: string;
  }): Promise<SandboxSnapshot> {
    const packet = this.packets[params.invoiceId];
    const rec = this.records[params.invoiceId];
    if (!packet || !rec) return this.getSnapshot();

    const beforeVal =
      params.fieldKey === 'total_amount'
        ? packet.extraction.totalMinor
        : params.fieldKey === 'subtotal'
          ? packet.extraction.subtotalMinor
          : params.fieldKey === 'tax'
            ? packet.extraction.taxMinor
            : packet.extraction.glCode;

    if (params.fieldKey === 'gl_code') {
      const cleaned = params.newValue.trim();
      if (!cleaned) return this.getSnapshot();
      packet.extraction.glCode = cleaned;

      // Record Tier 1B override event
      const ov: OverrideEvent = {
        overrideId: `ov_${Date.now()}_${this.overrides.length + 1}`,
        vendorId: packet.vendorMaster.vendorId,
        invoiceId: packet.id,
        fieldKey: 'gl_code',
        fieldTier: 'tier1b_classification',
        fromValue: String(beforeVal),
        toValue: cleaned,
        actorId: 'ap_specialist_demo',
        timestampIso: new Date().toISOString()
      };
      this.overrides.push(ov);

      // Re-run Tier 1B distiller (>=2 matching edits triggers rule proposal!)
      const { proposedRules } = distillTier1bRule(this.overrides, 2);
      for (const prop of proposedRules) {
        if (!this.distilledRules.some((r) => r.ruleId === prop.ruleId)) {
          this.distilledRules.push(prop);
        }
      }
    } else {
      // Parse dollar input cleanly to minor units
      const numeric = Number(params.newValue.replace(/[$,\s]/g, ''));
      if (!Number.isFinite(numeric) || numeric < 0) return this.getSnapshot();
      const minor = Math.round(numeric * 100);
      const formatted = `$${(minor / 100).toFixed(2)}`;

      if (params.fieldKey === 'total_amount') {
        packet.extraction.totalMinor = minor;
        const s = packet.extraction.spansByField.total_amount?.[0];
        if (s) {
          s.exactQuote = formatted;
          s.ocrConfidence = 0.99; // human-verified reading of blurry scan
        }
        packet.extraction.injectionInput.pdfTextFields.total_amount = formatted;
        packet.extraction.injectionInput.visionOcrFields.total_amount = formatted;
      } else if (params.fieldKey === 'subtotal') {
        packet.extraction.subtotalMinor = minor;
        const s = packet.extraction.spansByField.subtotal?.[0];
        if (s) {
          s.exactQuote = formatted;
          s.ocrConfidence = 0.99;
        }
      } else if (params.fieldKey === 'tax') {
        packet.extraction.taxMinor = minor;
        const s = packet.extraction.spansByField.tax?.[0];
        if (s) {
          s.exactQuote = formatted;
          s.ocrConfidence = 0.99;
        }
      }
    }

    const diff: FieldDiffEntry = {
      field: params.fieldKey,
      before:
        params.fieldKey === 'gl_code'
          ? String(beforeVal)
          : `$${(Number(beforeVal) / 100).toFixed(2)}`,
      after:
        params.fieldKey === 'gl_code'
          ? params.newValue
          : `$${Number(params.newValue.replace(/[$,\s]/g, '')).toFixed(2)}`
    };
    rec.editHistory = [...rec.editHistory, diff];

    // Refresh coordinator snapshot & bump version cleanly for the reviewer's own edit
    const runId = `run_${packet.id}`;
    this.coordinator.mutateExternalState(runId, {
      invoiceSnapshot: {
        totalMinor: packet.extraction.totalMinor,
        subtotalMinor: packet.extraction.subtotalMinor,
        taxMinor: packet.extraction.taxMinor,
        glCode: packet.extraction.glCode,
        costCenter: packet.extraction.costCenter
      }
    });

    const updated = await this.evaluateAndRegisterPacket(packet, false);
    await this.ledger.append({
      entryId: `edit_${packet.id}_${Date.now()}`,
      timestampIso: new Date().toISOString(),
      actorId: 'ap_specialist_demo',
      invoiceId: packet.id,
      action: 'EDITED',
      rolloutStage: this.rolloutStage,
      policyVersionHash: updated.evaluation.shadowResult.policyVersionHash,
      actionDigest: updated.currentActionDigest,
      fieldDiff: [diff],
      payload: {
        totalAmountMinor: packet.extraction.totalMinor,
        glCode: packet.extraction.glCode
      }
    });

    return this.getSnapshot();
  }

  /**
   * Commits Approve / Edit-then-Approve / Reject / Escalate via AtomicApprovalCoordinator CAS
   * and appends to the SHA-256 hash-chained ledger.
   */
  async commitAction(params: {
    invoiceId: string;
    action: 'approve' | 'edit_then_approve' | 'reject' | 'escalate';
    actorId?: string;
    overrideStaleDigest?: string;
    overrideStateVersion?: number;
  }): Promise<{ snapshot: SandboxSnapshot; commitResult: ApprovalCommitResult }> {
    const rec = this.records[params.invoiceId];
    const packet = this.packets[params.invoiceId];
    if (!rec || !packet) {
      throw new Error(`Unknown invoice ${params.invoiceId}`);
    }

    const actorId = params.actorId ?? 'ap_specialist_demo';
    const finalPayload = {
      totalMinor: packet.extraction.totalMinor,
      subtotalMinor: packet.extraction.subtotalMinor,
      taxMinor: packet.extraction.taxMinor,
      glCode: packet.extraction.glCode,
      costCenter: packet.extraction.costCenter
    };

    const commitResult = await this.coordinator.commitApproval({
      runId: rec.approvalState.runId,
      actorId,
      action: params.action,
      idempotencyKey: `idem_${packet.id}_${params.action}_${Date.now()}`,
      expectedStateVersion: params.overrideStateVersion ?? rec.approvalState.stateVersion,
      expectedActionDigest: params.overrideStaleDigest ?? rec.currentActionDigest,
      leaseFencingToken: rec.approvalState.leaseFencingToken,
      finalPayload,
      committedAtIso: new Date().toISOString()
    });

    rec.lastCommitResult = commitResult;

    if (commitResult.httpStatus === 200) {
      rec.uiStatus =
        params.action === 'reject'
          ? 'rejected'
          : params.action === 'escalate'
            ? 'escalated'
            : 'approved';

      // Update vendor trust calibration
      const vId = packet.vendorMaster.vendorId;
      const curTrust = this.vendorTrusts[vId];
      if (curTrust) {
        const outcome =
          rec.editHistory.length > 0 ? 'human_override' : 'clean_verified';
        this.vendorTrusts[vId] = recordVendorOutcome(curTrust, outcome);
      }

      // Append rollout observation
      this.rolloutObservations.push({
        invoiceId: packet.id,
        vendorId: vId,
        amountMinor: packet.extraction.totalMinor,
        hadHumanOverride: rec.editHistory.length > 0,
        hadSilentError: false,
        silentErrorAmountMinor: 0,
        epoch: {
          policyVersionHash: rec.evaluation.shadowResult.policyVersionHash,
          modelVersion: MODEL_VERSION
        }
      });

      await this.ledger.append({
        entryId: `act_${packet.id}_${Date.now()}`,
        timestampIso: new Date().toISOString(),
        actorId,
        invoiceId: packet.id,
        action:
          params.action === 'reject'
            ? 'REJECTED'
            : params.action === 'escalate'
              ? 'ESCALATED_CFO'
              : 'APPROVED',
        rolloutStage: this.rolloutStage,
        policyVersionHash: rec.evaluation.shadowResult.policyVersionHash,
        actionDigest: commitResult.actionDigest ?? rec.currentActionDigest,
        fieldDiff: rec.editHistory,
        payload: {
          totalAmountMinor: packet.extraction.totalMinor,
          outboxEventId: commitResult.outboxEvent?.eventId ?? null
        }
      });
    } else if (commitResult.httpStatus === 409) {
      await this.ledger.append({
        entryId: `stale_${packet.id}_${Date.now()}`,
        timestampIso: new Date().toISOString(),
        actorId,
        invoiceId: packet.id,
        action: 'STALE_AUTH_REJECTED',
        rolloutStage: this.rolloutStage,
        policyVersionHash: rec.evaluation.shadowResult.policyVersionHash,
        actionDigest: rec.currentActionDigest,
        fieldDiff: commitResult.fieldDiff ?? [],
        payload: {
          code: commitResult.code,
          message: commitResult.message
        }
      });
    }

    await this.evaluateAndRegisterPacket(packet, false);
    return { snapshot: await this.getSnapshot(), commitResult };
  }

  /**
   * Trust Lab Simulator 1: Mid-flight ERP drift -> triggers real 409 STALE_AUTHORIZATION with field diff!
   */
  async simulateMidFlight409Drift(invoiceId: string): Promise<{
    snapshot: SandboxSnapshot;
    commitResult: ApprovalCommitResult;
  }> {
    const rec = this.records[invoiceId];
    if (!rec) throw new Error(`Unknown invoice ${invoiceId}`);

    const staleDigest = rec.currentActionDigest;
    const staleVersion = rec.approvalState.stateVersion;

    // External ERP mutates vendor bank hash & PO amount behind reviewer's back
    this.coordinator.mutateExternalState(rec.approvalState.runId, {
      vendorBankHash: 'sha256_bank_DRIFTED_MIDFLIGHT_9999',
      poSnapshot: { ...rec.approvalState.poSnapshot, status: 'amended_midflight' }
    });

    return this.commitAction({
      invoiceId,
      action: 'approve',
      overrideStaleDigest: staleDigest,
      overrideStateVersion: staleVersion
    });
  }

  /**
   * Trust Lab Simulator 2: 1-bit ledger payload tamper -> verifyLedgerChain() catches it instantly!
   */
  async simulateLedgerOneBitTamper(): Promise<SandboxSnapshot> {
    const head = this.ledger.getHead();
    if (head.lastSeq >= 1) {
      this.ledger.simulateOneBitTamper(Math.min(2, head.lastSeq));
    }
    return this.getSnapshot();
  }

  /**
   * Trust Lab Simulator 3: Split-Invoice Structuring Attack (injects 2 prior $950 bills in last 24h on Northstar)
   */
  async simulateSplitInvoiceStructuring(): Promise<SandboxSnapshot> {
    const inv2041 = this.packets['INV-2041'];
    if (!inv2041) return this.getSnapshot();

    this.splitStructuringInjected = true;
    const priorHistory: HistoricalPaymentRecord[] = [
      {
        invoiceId: 'INV-2041-A',
        invoiceNumber: 'INV-2039',
        vendorId: 'vnd_northstar',
        poNumber: 'PO-8821',
        amountMinor: 98_000,
        currency: 'USD',
        invoiceDate: '2026-12-20',
        approvedAt: '2026-12-20T06:00:00Z',
        autoApproved: true
      },
      {
        invoiceId: 'INV-2041-B',
        invoiceNumber: 'INV-2040',
        vendorId: 'vnd_northstar',
        poNumber: 'PO-8821',
        amountMinor: 98_000,
        currency: 'USD',
        invoiceDate: '2026-12-20',
        approvedAt: '2026-12-20T10:30:00Z',
        autoApproved: true
      }
    ];
    inv2041.history = priorHistory; // $980 + $980 + $640 = $2,600 > $2,500 rolling 24h cap!
    await this.evaluateAndRegisterPacket(inv2041, false);
    return this.getSnapshot();
  }

  /**
   * Trust Lab Simulator 4: Inject 1 silent error on a vendor -> trips Instant Circuit Breaker immediately!
   */
  async simulateVendorSilentError(vendorId: string): Promise<SandboxSnapshot> {
    const cur = this.vendorTrusts[vendorId];
    if (!cur) return this.getSnapshot();

    this.vendorTrusts[vendorId] = recordVendorOutcome(cur, 'silent_error', new Date().toISOString());
    const polHash = await computePolicyVersionHash(this.policyConfig);

    this.rolloutObservations.push({
      invoiceId: `AUDIT-ERR-${Date.now().toString().slice(-4)}`,
      vendorId,
      amountMinor: 42_000,
      hadHumanOverride: false,
      hadSilentError: true,
      silentErrorAmountMinor: 14_500, // $145 > $100 monetary breaker!
      epoch: { policyVersionHash: polHash, modelVersion: MODEL_VERSION }
    });

    await this.ledger.append({
      entryId: `cb_${vendorId}_${Date.now()}`,
      timestampIso: new Date().toISOString(),
      actorId: 'post_audit_canary',
      invoiceId: `CANARY-${vendorId}`,
      action: 'CIRCUIT_BREAKER_TRIPPED',
      rolloutStage: this.rolloutStage,
      policyVersionHash: polHash,
      actionDigest: 'circuit_breaker_v2',
      fieldDiff: [{ field: 'vendor.stage', before: 'micro_graduated', after: 'assisted_review' }],
      payload: { vendorId, betaPenalty: 10, cooldownCleanInvoices: 10 }
    });

    return this.reevaluateAll();
  }

  /**
   * Tier 1B GL Rule promotion & 1-click rollback
   */
  async promoteOrRollbackRule(
    ruleId: string,
    targetStatus: 'active' | 'rolled_back'
  ): Promise<SandboxSnapshot> {
    const rule = this.distilledRules.find((r) => r.ruleId === ruleId);
    if (!rule) return this.getSnapshot();
    rule.status = targetStatus;
    if (targetStatus === 'rolled_back') {
      rule.rolledBackAtIso = new Date().toISOString();
    }
    const polHash = await computePolicyVersionHash(this.policyConfig);
    await this.ledger.append({
      entryId: `rule_${ruleId}_${Date.now()}`,
      timestampIso: new Date().toISOString(),
      actorId: 'ap_lead_demo',
      invoiceId: `RULE-${rule.vendorId}`,
      action: targetStatus === 'active' ? 'RULE_PROMOTED' : 'RULE_ROLLED_BACK',
      rolloutStage: this.rolloutStage,
      policyVersionHash: polHash,
      actionDigest: rule.ruleId,
      fieldDiff: [{ field: `rule.${rule.fieldKey}`, before: rule.fromValue, after: rule.toValue }],
      payload: { ruleId, status: targetStatus, tier: 'tier1b_classification' }
    });
    return this.getSnapshot();
  }

  /**
   * Seed a second identical GL override so evaluators can immediately see Tier 1B >=2x rule distillation live.
   */
  async triggerDemoGlRuleDistillation(): Promise<SandboxSnapshot> {
    const now = new Date().toISOString();
    this.overrides.push(
      {
        overrideId: `ov_demo_1_${Date.now()}`,
        vendorId: 'vnd_northstar',
        invoiceId: 'INV-2038',
        fieldKey: 'gl_code',
        fieldTier: 'tier1b_classification',
        fromValue: '5120',
        toValue: '5125',
        actorId: 'ap_specialist_demo',
        timestampIso: now
      },
      {
        overrideId: `ov_demo_2_${Date.now()}`,
        vendorId: 'vnd_northstar',
        invoiceId: 'INV-2041',
        fieldKey: 'gl_code',
        fieldTier: 'tier1b_classification',
        fromValue: '5120',
        toValue: '5125',
        actorId: 'ap_specialist_demo',
        timestampIso: now
      }
    );
    const { proposedRules } = distillTier1bRule(this.overrides, 2);
    for (const prop of proposedRules) {
      if (!this.distilledRules.some((r) => r.ruleId === prop.ruleId)) {
        this.distilledRules.push(prop);
      }
    }
    return this.getSnapshot();
  }

  async getSnapshot(): Promise<SandboxSnapshot> {
    const polHash = await computePolicyVersionHash(this.policyConfig);
    const ledgerVerification = await this.ledger.verify();
    const rolloutGate = evaluateRolloutGate({
      epoch: { policyVersionHash: polHash, modelVersion: MODEL_VERSION },
      observations: this.rolloutObservations
    });

    return {
      workspaceId: this.workspaceId,
      rolloutStage: this.rolloutStage,
      opsLeadXRayEnabled: this.opsLeadXRayEnabled,
      onboardingCompleted: this.onboardingCompleted,
      policyConfig: structuredClone(this.policyConfig),
      vendorTrusts: structuredClone(this.vendorTrusts),
      overrides: structuredClone(this.overrides),
      distilledRules: structuredClone(this.distilledRules),
      rolloutObservations: structuredClone(this.rolloutObservations),
      ledgerEntries: this.ledger.getEntries(),
      ledgerCheckpoints: this.ledger.getCheckpoints(),
      ledgerVerification,
      records: structuredClone(this.records),
      rolloutGate,
      splitStructuringInjected: this.splitStructuringInjected
    };
  }
}

/**
 * Optional BYOK live extraction helper (Gemini / OpenAI) with strict 8,000ms AbortController timeout.
 * Zero API key is ever required for the default sandbox; keys stay strictly in browser memory.
 */
export async function runByokLiveExtraction(params: {
  provider: 'gemini' | 'openai';
  apiKey: string;
  invoiceText: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; latencyMs: number; timedOut: boolean; extracted?: Record<string, unknown>; error?: string }> {
  const start = performance.now();
  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 8000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const prompt = `Extract JSON with keys vendor_name, invoice_number, total_amount, subtotal, tax, po_number, remit_bank_last4 from this invoice text. Return JSON only.\n\n${params.invoiceText}`;

  try {
    if (params.provider === 'gemini') {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(params.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json' }
          })
        }
      );
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        error?: { message?: string };
      };
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - start),
          timedOut: false,
          error: data.error?.message ?? `HTTP ${res.status}`
        };
      }
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        timedOut: false,
        extracted: JSON.parse(rawText) as Record<string, unknown>
      };
    } else {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }]
        })
      });
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        error?: { message?: string };
      };
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - start),
          timedOut: false,
          error: data.error?.message ?? `HTTP ${res.status}`
        };
      }
      const rawText = data.choices?.[0]?.message?.content ?? '{}';
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        timedOut: false,
        extracted: JSON.parse(rawText) as Record<string, unknown>
      };
    }
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      timedOut: isAbort,
      error: isAbort
        ? `Aborted at ${timeoutMs}ms SLA ceiling — degraded safely to deterministic local OCR.`
        : err instanceof Error
          ? err.message
          : 'Network error'
    };
  } finally {
    clearTimeout(timer);
  }
}
