import yaml from 'js-yaml';
import { sha256JcsHex } from '../crypto/jcs.ts';
import type {
  PolicyDecision,
  PolicyRule,
  RolloutStage,
  ShadowEvaluationResult
} from '../types.ts';

export interface PolicyConfig {
  version: string;
  autoApproveMaxMinor: number;
  microGraduatedMaxMinor: number;
  cognitiveForcingThresholdMinor: number;
  rolling24hCapMinor: number;
  minOcrConfidenceForAuto: number;
  requireGoodsReceiptAboveMinor: number;
  rules: PolicyRule[];
}

export interface PolicyEvaluationContext {
  invoiceId: string;
  vendorId: string;
  totalAmountMinor: number;
  currency: string;
  minFieldOcrConfidence: number;
  hasAnyRedField: boolean;
  hasAnyAmberField: boolean;
  checksumOk: boolean;
  bankHashVerified: boolean;
  isDuplicate: boolean;
  isStructuringBlocked: boolean;
  injectionDenied: boolean;
  hasMissingGoodsReceipt: boolean;
  hasPolicyConflictRequiringReview: boolean;
  vendorMicroGraduated: boolean;
  vendorCircuitBreakerTripped: boolean;
  isCanaryHoldout: boolean;
  evaluatedAtIso: string;
}

export interface PolicySnapshot {
  snapshotId: string;
  invoiceId: string;
  vendorId: string;
  totalAmountMinor: number;
  currency: string;
  /** Ground-truth label recorded later from human review or post-payment audit */
  groundTruthHasError: boolean;
  groundTruthAction: 'approve' | 'edit_then_approve' | 'reject' | 'escalate';
  context: PolicyEvaluationContext;
}

export interface CounterfactualReplayReport {
  candidatePolicyVersionHash: string;
  totalSnapshots: number;
  wouldAutoApproveCount: number;
  wouldRequireReviewCount: number;
  wouldEscalateCfoCount: number;
  wouldDenyCount: number;
  /** Critical safety metric: invoices with groundTruthHasError=true that candidate policy would have auto-approved */
  unsafeAutoApprovals: number;
  preventedErrors: number;
  estimatedMinutesSaved: number;
  perInvoiceDiff: Array<{
    invoiceId: string;
    decision: PolicyDecision['type'];
    groundTruthHasError: boolean;
    unsafe: boolean;
    reasonCodes: string[];
  }>;
}

export function parsePolicyYaml(yamlSource: string): PolicyConfig {
  const parsed = yaml.load(yamlSource);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid policy YAML document');
  }
  return parsed as PolicyConfig;
}

export async function computePolicyVersionHash(config: PolicyConfig): Promise<string> {
  return sha256JcsHex({
    version: config.version,
    autoApproveMaxMinor: config.autoApproveMaxMinor,
    microGraduatedMaxMinor: config.microGraduatedMaxMinor,
    cognitiveForcingThresholdMinor: config.cognitiveForcingThresholdMinor,
    rolling24hCapMinor: config.rolling24hCapMinor,
    minOcrConfidenceForAuto: config.minOcrConfidenceForAuto,
    requireGoodsReceiptAboveMinor: config.requireGoodsReceiptAboveMinor,
    rules: config.rules
  });
}

/**
 * Pure-TS 4-State Policy Evaluator ('approved' | 'user-approval' | 'denied' | 'escalate-cfo').
 * Evaluates Tier 0 non-waivable hard controls BEFORE any auto-approve eligibility.
 */
export function evaluatePolicyDecision(
  ctx: PolicyEvaluationContext,
  config: PolicyConfig
): PolicyDecision {
  const reasonCodes: string[] = [];

  // Tier 0 Hard Blocks — NEVER auto-approved under any rollout stage or vendor trust score
  if (ctx.injectionDenied) {
    return {
      type: 'denied',
      reasonCodes: ['PROMPT_INJECTION_SUSPECTED'],
      humanSummary: 'Blocked: suspicious hidden prompt or PDF-vs-vision financial divergence detected.',
      requiresCognitiveForcing: true,
      isCanaryHoldout: false
    };
  }

  if (!ctx.bankHashVerified) {
    return {
      type: 'escalate-cfo',
      reasonCodes: ['BANK_REMITTANCE_CHANGED'],
      humanSummary:
        'CFO hard block: remit-to bank account does not match Master Vendor Record (BEC protection).',
      requiresCognitiveForcing: true,
      isCanaryHoldout: false
    };
  }

  if (ctx.isDuplicate) {
    return {
      type: 'denied',
      reasonCodes: ['DUPLICATE_INVOICE_DETECTED'],
      humanSummary: 'Blocked: matches an existing invoice in payment history.',
      requiresCognitiveForcing: true,
      isCanaryHoldout: false
    };
  }

  if (ctx.totalAmountMinor <= 0) {
    return {
      type: 'denied',
      reasonCodes: ['NON_POSITIVE_AMOUNT'],
      humanSummary: 'Blocked: invoice total must be strictly positive (credit memos use separate workflow).',
      requiresCognitiveForcing: true,
      isCanaryHoldout: false
    };
  }

  if (!ctx.checksumOk) {
    return {
      type: 'user-approval',
      reasonCodes: ['ARITHMETIC_CHECKSUM_FAILED'],
      humanSummary: 'Needs review: subtotal + tax does not equal invoice total.',
      requiresCognitiveForcing: true,
      isCanaryHoldout: false
    };
  }

  if (ctx.isStructuringBlocked) {
    return {
      type: 'escalate-cfo',
      reasonCodes: ['SPLIT_INVOICE_STRUCTURING_DETECTED'],
      humanSummary: `CFO escalation: rolling 24h spend exceeds anti-structuring cap ($${(config.rolling24hCapMinor / 100).toFixed(2)}).`,
      requiresCognitiveForcing: true,
      isCanaryHoldout: false
    };
  }

  const highStakes = ctx.totalAmountMinor >= config.cognitiveForcingThresholdMinor;
  if (highStakes) {
    reasonCodes.push('HIGH_STAKES_ABOVE_1000');
  }
  if (ctx.hasAnyRedField) {
    reasonCodes.push('RED_GROUNDING_FIELD');
  }
  if (ctx.minFieldOcrConfidence < config.minOcrConfidenceForAuto) {
    reasonCodes.push('LOW_OCR_CONFIDENCE');
  }
  if (ctx.hasMissingGoodsReceipt && ctx.totalAmountMinor >= config.requireGoodsReceiptAboveMinor) {
    reasonCodes.push('MISSING_GOODS_RECEIPT');
  }
  if (ctx.hasPolicyConflictRequiringReview) {
    reasonCodes.push('POLICY_CONFLICT_REVIEW');
  }
  if (ctx.vendorCircuitBreakerTripped) {
    reasonCodes.push('VENDOR_CIRCUIT_BREAKER_ACTIVE');
  }
  if (ctx.hasAnyAmberField) {
    reasonCodes.push('AMBER_FIELD_REVIEW');
  }

  if (reasonCodes.length > 0) {
    return {
      type: 'user-approval',
      reasonCodes,
      humanSummary: highStakes
        ? 'High-stakes invoice (>=$1,000): requires explicit human verification before payment release.'
        : `Requires AP specialist review (${reasonCodes.join(', ')}).`,
      requiresCognitiveForcing:
        highStakes || ctx.hasPolicyConflictRequiringReview || ctx.hasAnyRedField,
      isCanaryHoldout: false
    };
  }

  // Adaptive Blind Canary holdout: randomly routes a % of eligible clean bills to human review
  if (ctx.isCanaryHoldout) {
    return {
      type: 'user-approval',
      reasonCodes: ['BLIND_CANARY_HOLDOUT'],
      humanSummary: 'Selected for blind canary audit to keep silent-error metrics unbiased.',
      requiresCognitiveForcing: false,
      isCanaryHoldout: true
    };
  }

  // Eligible for selective auto-approve only under cap AND graduated vendor trust
  const effectiveAutoCap = ctx.vendorMicroGraduated
    ? Math.min(config.autoApproveMaxMinor, config.microGraduatedMaxMinor)
    : config.autoApproveMaxMinor;

  if (ctx.totalAmountMinor < effectiveAutoCap && ctx.vendorMicroGraduated) {
    return {
      type: 'approved',
      reasonCodes: ['SELECTIVE_AUTO_APPROVED'],
      humanSummary: 'All 3-way checks, bank hash, checksum, and micro-graduated vendor gates passed.',
      requiresCognitiveForcing: false,
      isCanaryHoldout: false
    };
  }

  return {
    type: 'user-approval',
    reasonCodes: ctx.vendorMicroGraduated ? ['EXCEEDS_AUTO_CAP'] : ['VENDOR_NOT_GRADUATED'],
    humanSummary: ctx.vendorMicroGraduated
      ? 'Invoice exceeds vendor micro-graduation auto-approve limit; routed to 1-click review.'
      : 'Vendor has not yet completed micro-graduation (n>=20 clean invoices); routed to assisted review.',
    requiresCognitiveForcing: highStakes,
    isCanaryHoldout: false
  };
}

/**
 * FAIL-CLOSED Shadow Wrapper (replaces @ai-sdk/policy-opa's catastrophic fail-open shadow()).
 * INVARIANT: Whenever rolloutStage === 'shadow' (or 'assisted_review' or 'halted'),
 * effective.type NEVER equals 'approved'.
 * In 'shadow' mode, blindUiHideAiPills is true unless Ops Lead explicitly enables Shadow X-Ray.
 */
export async function failClosedShadow(params: {
  rolloutStage: RolloutStage;
  context: PolicyEvaluationContext;
  config: PolicyConfig;
  opsLeadXRayEnabled?: boolean;
}): Promise<ShadowEvaluationResult> {
  const policyVersionHash = await computePolicyVersionHash(params.config);
  const shadowRecommendation = evaluatePolicyDecision(params.context, params.config);

  let effective: PolicyDecision;

  if (params.rolloutStage === 'halted') {
    effective = {
      type: shadowRecommendation.type === 'denied' ? 'denied' : 'user-approval',
      reasonCodes: ['ROLLOUT_HALTED_FAIL_CLOSED', ...shadowRecommendation.reasonCodes],
      humanSummary: 'Automation halted by circuit breaker or kill-switch; human review mandatory.',
      requiresCognitiveForcing: true,
      isCanaryHoldout: false
    };
  } else if (params.rolloutStage === 'shadow') {
    // HARD FAIL-CLOSED GUARANTEE: shadow mode NEVER returns effective.type === 'approved'
    if (shadowRecommendation.type === 'approved') {
      effective = {
        type: 'user-approval',
        reasonCodes: ['SHADOW_MODE_FAIL_CLOSED'],
        humanSummary:
          'Shadow Mode active: AI recommendation logged silently; human AP workflow remains authoritative.',
        requiresCognitiveForcing: false,
        isCanaryHoldout: false
      };
    } else {
      effective = {
        ...shadowRecommendation,
        reasonCodes: ['SHADOW_MODE_OBSERVING', ...shadowRecommendation.reasonCodes]
      };
    }
  } else if (params.rolloutStage === 'assisted_review') {
    if (shadowRecommendation.type === 'approved') {
      effective = {
        type: 'user-approval',
        reasonCodes: ['ASSISTED_REVIEW_HUMAN_CONFIRM'],
        humanSummary: 'Assisted Review stage: all checks green; awaiting 1-click human approval.',
        requiresCognitiveForcing: false,
        isCanaryHoldout: false
      };
    } else {
      effective = shadowRecommendation;
    }
  } else {
    // selective_auto_approve: only micro-graduated, below-cap, zero-anomaly, non-canary invoices auto-approve
    effective = shadowRecommendation;
  }

  const snapshotId = await sha256JcsHex({
    invoiceId: params.context.invoiceId,
    policyVersionHash,
    evaluatedAt: params.context.evaluatedAtIso
  });

  return {
    rolloutStage: params.rolloutStage,
    effective,
    shadowRecommendation,
    policyVersionHash,
    blindUiHideAiPills: params.rolloutStage === 'shadow' && !params.opsLeadXRayEnabled,
    evaluatedAt: params.context.evaluatedAtIso,
    snapshotId: snapshotId.slice(0, 16)
  };
}

/**
 * Counterfactual Policy Replay over stored snapshots:
 * Simulates how a candidate policy threshold would have behaved on historical invoices
 * without touching live payouts.
 */
export async function replayPolicyOverSnapshots(
  snapshots: PolicySnapshot[],
  candidateConfig: PolicyConfig
): Promise<CounterfactualReplayReport> {
  const candidatePolicyVersionHash = await computePolicyVersionHash(candidateConfig);
  let wouldAutoApproveCount = 0;
  let wouldRequireReviewCount = 0;
  let wouldEscalateCfoCount = 0;
  let wouldDenyCount = 0;
  let unsafeAutoApprovals = 0;
  let preventedErrors = 0;

  const perInvoiceDiff: CounterfactualReplayReport['perInvoiceDiff'] = [];

  for (const snap of snapshots) {
    const decision = evaluatePolicyDecision(snap.context, candidateConfig);
    let unsafe = false;

    if (decision.type === 'approved') {
      wouldAutoApproveCount++;
      if (snap.groundTruthHasError) {
        unsafe = true;
        unsafeAutoApprovals++;
      }
    } else if (decision.type === 'user-approval') {
      wouldRequireReviewCount++;
      if (snap.groundTruthHasError) preventedErrors++;
    } else if (decision.type === 'escalate-cfo') {
      wouldEscalateCfoCount++;
      if (snap.groundTruthHasError) preventedErrors++;
    } else {
      wouldDenyCount++;
      if (snap.groundTruthHasError) preventedErrors++;
    }

    perInvoiceDiff.push({
      invoiceId: snap.invoiceId,
      decision: decision.type,
      groundTruthHasError: snap.groundTruthHasError,
      unsafe,
      reasonCodes: decision.reasonCodes
    });
  }

  // Empirical time saved: manual review ~4.2 min vs auto-approved ~0.1 min
  const estimatedMinutesSaved = Number((wouldAutoApproveCount * 4.1).toFixed(1));

  return {
    candidatePolicyVersionHash,
    totalSnapshots: snapshots.length,
    wouldAutoApproveCount,
    wouldRequireReviewCount,
    wouldEscalateCfoCount,
    wouldDenyCount,
    unsafeAutoApprovals,
    preventedErrors,
    estimatedMinutesSaved,
    perInvoiceDiff
  };
}
