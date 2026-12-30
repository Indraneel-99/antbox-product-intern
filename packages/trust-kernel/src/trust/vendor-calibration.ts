import type { FieldTier } from '../types.ts';

export interface VendorTrustState {
  vendorId: string;
  vendorName: string;
  /** Discounted Beta-Binomial parameters (temporal decay gamma = 0.95) */
  alpha: number;
  beta: number;
  gamma: number;
  totalVerifiedInvoices: number;
  cleanVerifiedStreak: number;
  humanOverridesCount: number;
  silentErrorsCount: number;
  /** Instant Circuit Breaker: when > 0, vendor is locked in assisted_review until N clean verified invoices pass */
  circuitBreakerRemainingClean: number;
  circuitBreakerLastTrippedAt?: string;
  microGraduated: boolean;
}

export interface VendorTrustMetrics {
  posteriorMean: number;
  conservativeLowerBound: number;
  adaptiveCanaryRate: number;
  eligibleForMicroGraduation: boolean;
  circuitBreakerActive: boolean;
  empiricalSummary: string;
}

export interface OverrideEvent {
  overrideId: string;
  vendorId: string;
  invoiceId: string;
  fieldKey: string;
  fieldTier: FieldTier;
  fromValue: string;
  toValue: string;
  actorId: string;
  timestampIso: string;
}

export interface DistilledClassificationRule {
  ruleId: string;
  vendorId: string;
  fieldKey: 'gl_code' | 'cost_center';
  fromValue: string;
  toValue: string;
  supportingOverrideIds: string[];
  status: 'proposed' | 'active' | 'rolled_back';
  createdAtIso: string;
  rolledBackAtIso?: string;
}

export interface RuleDryRunPreview {
  rule: DistilledClassificationRule;
  matchedInvoiceIds: string[];
  matchCount: number;
  safeTierConfirmed: true;
}

const ALLOWED_TIER1B_DISTILL_FIELDS = new Set(['gl_code', 'cost_center']);

export function createInitialVendorTrust(
  vendorId: string,
  vendorName: string,
  seed?: Partial<VendorTrustState>
): VendorTrustState {
  return {
    vendorId,
    vendorName,
    alpha: seed?.alpha ?? 2,
    beta: seed?.beta ?? 2,
    gamma: seed?.gamma ?? 0.95,
    totalVerifiedInvoices: seed?.totalVerifiedInvoices ?? 0,
    cleanVerifiedStreak: seed?.cleanVerifiedStreak ?? 0,
    humanOverridesCount: seed?.humanOverridesCount ?? 0,
    silentErrorsCount: seed?.silentErrorsCount ?? 0,
    circuitBreakerRemainingClean: seed?.circuitBreakerRemainingClean ?? 0,
    circuitBreakerLastTrippedAt: seed?.circuitBreakerLastTrippedAt,
    microGraduated: seed?.microGraduated ?? false
  };
}

/**
 * Adaptive Blind Canary Holdout Schedule:
 *  - n < 20 invoices: 20% blind canary holdout
 *  - 20 <= n < 100 invoices: 10% blind canary holdout
 *  - n >= 100 invoices: 5% blind canary holdout (never drops to 0% -> defeats Silent-Error Observability Paradox!)
 */
export function getAdaptiveCanaryRate(totalVerifiedInvoices: number): number {
  if (totalVerifiedInvoices < 20) return 0.2;
  if (totalVerifiedInvoices < 100) return 0.1;
  return 0.05;
}

/**
 * Deterministic reproducible canary selector using FNV-1a 32-bit hash over (invoiceId, vendorId, salt).
 */
export function selectBlindCanary(params: {
  invoiceId: string;
  vendorId: string;
  canaryRate: number;
  salt?: string;
}): boolean {
  if (params.canaryRate <= 0) return false;
  if (params.canaryRate >= 1) return true;
  const key = `${params.vendorId}::${params.invoiceId}::${params.salt ?? 'canary-v2'}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unit = (hash >>> 0) / 4294967296;
  return unit < params.canaryRate;
}

export function computeVendorTrustMetrics(state: VendorTrustState): VendorTrustMetrics {
  const sum = state.alpha + state.beta;
  const mean = sum > 0 ? state.alpha / sum : 0.5;
  // Normal approximation to Beta posterior lower 95% bound (clamped [0, 1])
  const variance = sum > 0 ? (state.alpha * state.beta) / (sum * sum * (sum + 1)) : 0.25;
  const std = Math.sqrt(variance);
  const conservativeLowerBound = Math.max(0, Math.min(1, mean - 1.645 * std));

  const circuitBreakerActive = state.circuitBreakerRemainingClean > 0;
  const adaptiveCanaryRate = getAdaptiveCanaryRate(state.totalVerifiedInvoices);

  // Per-vendor micro-graduation: n >= 20 verified, 0 active circuit breaker, clean streak >= 10, conservative bound >= 0.80
  const eligibleForMicroGraduation =
    !circuitBreakerActive &&
    state.totalVerifiedInvoices >= 20 &&
    state.cleanVerifiedStreak >= 10 &&
    state.silentErrorsCount === 0 &&
    conservativeLowerBound >= 0.8;

  const accuracyPct =
    state.totalVerifiedInvoices > 0
      ? Math.round(
          ((state.totalVerifiedInvoices - state.humanOverridesCount - state.silentErrorsCount) /
            state.totalVerifiedInvoices) *
            100
        )
      : 0;

  const empiricalSummary = circuitBreakerActive
    ? `Circuit breaker active (${state.circuitBreakerRemainingClean} clean verified invoices needed to re-enable auto-approve).`
    : state.totalVerifiedInvoices === 0
      ? 'New vendor — 0 prior verified invoices (20% blind canary holdout).'
      : `${state.totalVerifiedInvoices} verified invoices (${Math.max(0, accuracyPct)}% clean, ${state.silentErrorsCount} silent errors, ${Math.round(adaptiveCanaryRate * 100)}% blind canary).`;

  return {
    posteriorMean: Number(mean.toFixed(4)),
    conservativeLowerBound: Number(conservativeLowerBound.toFixed(4)),
    adaptiveCanaryRate,
    eligibleForMicroGraduation,
    circuitBreakerActive,
    empiricalSummary
  };
}

/**
 * Updates vendor trust with temporal decay (gamma = 0.95) so "boiling frog" drift cannot hide
 * behind stale historical volume.
 * - clean_verified: alpha = gamma * alpha + 1; beta = gamma * beta
 * - human_override: alpha = gamma * alpha; beta = gamma * beta + 1
 * - silent_error:   alpha = gamma * alpha; beta = gamma * beta + 10 AND Instant Circuit Breaker (10 clean bills cooldown)
 */
export function recordVendorOutcome(
  state: VendorTrustState,
  outcome: 'clean_verified' | 'human_override' | 'silent_error',
  timestampIso = new Date().toISOString()
): VendorTrustState {
  const next: VendorTrustState = { ...state };
  const g = next.gamma;

  // Keep a small floor so parameters never underflow to 0
  const decayedAlpha = Math.max(0.5, next.alpha * g);
  const decayedBeta = Math.max(0.5, next.beta * g);

  next.totalVerifiedInvoices += 1;

  if (outcome === 'clean_verified') {
    next.alpha = decayedAlpha + 1;
    next.beta = decayedBeta;
    next.cleanVerifiedStreak += 1;
    if (next.circuitBreakerRemainingClean > 0) {
      next.circuitBreakerRemainingClean -= 1;
    }
  } else if (outcome === 'human_override') {
    next.alpha = decayedAlpha;
    next.beta = decayedBeta + 1;
    next.humanOverridesCount += 1;
    next.cleanVerifiedStreak = 0;
  } else {
    // Silent monetary/coding error discovered post-approval: asymmetric penalty + instant demotion
    next.alpha = decayedAlpha;
    next.beta = decayedBeta + 10;
    next.silentErrorsCount += 1;
    next.cleanVerifiedStreak = 0;
    next.circuitBreakerRemainingClean = 10;
    next.circuitBreakerLastTrippedAt = timestampIso;
    next.microGraduated = false;
  }

  const metrics = computeVendorTrustMetrics(next);
  next.microGraduated = metrics.eligibleForMicroGraduation;
  return next;
}

/**
 * Tier 1B GL-Only Override-to-Rule Distiller:
 * - Strictly blocks distillation on Tier 0 financial controls (amounts, caps, bank accounts) or Tier 1A vendor identity.
 * - Requires >= 2 identical human edits on (vendorId, fieldKey, toValue) before proposing a rule.
 */
export function distillTier1bRule(
  overrides: OverrideEvent[],
  minMatchingEdits = 2
): {
  proposedRules: DistilledClassificationRule[];
  rejectedUnsafeOverrides: Array<{ overrideId: string; reason: string }>;
} {
  const rejectedUnsafeOverrides: Array<{ overrideId: string; reason: string }> = [];
  const buckets = new Map<string, OverrideEvent[]>();

  for (const ov of overrides) {
    if (ov.fieldTier !== 'tier1b_classification' || !ALLOWED_TIER1B_DISTILL_FIELDS.has(ov.fieldKey)) {
      rejectedUnsafeOverrides.push({
        overrideId: ov.overrideId,
        reason: `BLOCKED_NON_TIER1B_DISTILLATION: Field "${ov.fieldKey}" (${ov.fieldTier}) cannot be distilled into an automatic rule.`
      });
      continue;
    }
    const key = `${ov.vendorId}::${ov.fieldKey}::${ov.fromValue}::${ov.toValue}`;
    const list = buckets.get(key) ?? [];
    list.push(ov);
    buckets.set(key, list);
  }

  const proposedRules: DistilledClassificationRule[] = [];
  for (const group of buckets.values()) {
    if (group.length >= minMatchingEdits) {
      const sample = group[0]!;
      proposedRules.push({
        ruleId: `rule_t1b_${sample.vendorId}_${sample.fieldKey}_${sample.toValue}`.replace(
          /[^a-zA-Z0-9_-]/g,
          '_'
        ),
        vendorId: sample.vendorId,
        fieldKey: sample.fieldKey as 'gl_code' | 'cost_center',
        fromValue: sample.fromValue,
        toValue: sample.toValue,
        supportingOverrideIds: group.map((g) => g.overrideId),
        status: 'proposed',
        createdAtIso: group[group.length - 1]!.timestampIso
      });
    }
  }

  return { proposedRules, rejectedUnsafeOverrides };
}

export function dryRunTier1bRule(
  rule: DistilledClassificationRule,
  historicalInvoices: Array<{ invoiceId: string; vendorId: string; glCode: string; costCenter: string }>
): RuleDryRunPreview {
  const matchedInvoiceIds: string[] = [];
  for (const inv of historicalInvoices) {
    if (inv.vendorId !== rule.vendorId) continue;
    const currentVal = rule.fieldKey === 'gl_code' ? inv.glCode : inv.costCenter;
    if (currentVal === rule.fromValue) {
      matchedInvoiceIds.push(inv.invoiceId);
    }
  }
  return {
    rule,
    matchedInvoiceIds,
    matchCount: matchedInvoiceIds.length,
    safeTierConfirmed: true
  };
}

export function rollbackTier1bRule(
  rule: DistilledClassificationRule,
  timestampIso = new Date().toISOString()
): DistilledClassificationRule {
  return {
    ...rule,
    status: 'rolled_back',
    rolledBackAtIso: timestampIso
  };
}
