import type { PolicyRule, PolicyTier } from '../types.ts';

export interface ConflictResolution {
  conditionType: PolicyRule['conditionType'];
  winningRule: PolicyRule;
  overriddenRule: PolicyRule;
  tierEdge: string;
  resolutionReason: string;
  requiresHumanSignoff: boolean;
}

export interface StratifiedDagResult {
  activeRules: PolicyRule[];
  inactiveFutureRules: PolicyRule[];
  effectiveByCondition: Record<string, PolicyRule>;
  conflicts: ConflictResolution[];
  hasUnresolvedConflict: boolean;
  /** Structurally guaranteed true: edges only flow Tier 0 -> Tier 1 -> Tier 2 (DAG). */
  isAcyclic: true;
}

const EFFECT_SEVERITY: Record<PolicyRule['effect'], number> = {
  deny: 4,
  require_cfo: 3,
  require_approval: 2,
  override_value: 1,
  allow: 0
};

const TIER_LABELS: Record<PolicyTier, string> = {
  0: 'Tier 0 (Hard Control)',
  1: 'Tier 1 (Vendor MSA)',
  2: 'Tier 2 (Global Policy)'
};

function isEffectiveOnOrBefore(effectiveDate: string, invoiceDate: string): boolean {
  const eff = Date.parse(effectiveDate);
  const inv = Date.parse(invoiceDate);
  if (Number.isNaN(eff) || Number.isNaN(inv)) {
    return effectiveDate <= invoiceDate;
  }
  return eff <= inv;
}

/**
 * 3-Tier Stratified DAG Conflict Engine:
 *   Tier 0: Non-waivable Hard Controls (>=$1k cap, BEC bank lock, duplicates, math, injection, structuring)
 *   Tier 1: Vendor MSA (scoped by vendorId && effective_date <= invoice_date)
 *   Tier 2: Global Finance Policy (scoped by effective_date <= invoice_date)
 *
 * Strictly acyclic by stratification: lower tier number ALWAYS dominates higher tier number.
 * Within the same tier, stricter control or newer effectiveDate wins deterministically;
 * identical-tier identical-date contradictory overrides flag requiresHumanSignoff = true.
 */
export function resolveStratifiedConflicts(params: {
  rules: PolicyRule[];
  vendorId: string;
  invoiceDate: string;
}): StratifiedDagResult {
  const activeRules: PolicyRule[] = [];
  const inactiveFutureRules: PolicyRule[] = [];

  for (const rule of params.rules) {
    if (rule.vendorId && rule.vendorId !== params.vendorId) {
      continue;
    }
    if (!isEffectiveOnOrBefore(rule.effectiveDate, params.invoiceDate)) {
      inactiveFutureRules.push(rule);
      continue;
    }
    activeRules.push(rule);
  }

  // Group active rules by conditionType so conflicting directives on the same control are explicitly resolved
  const byCondition = new Map<string, PolicyRule[]>();
  for (const rule of activeRules) {
    const list = byCondition.get(rule.conditionType) ?? [];
    list.push(rule);
    byCondition.set(rule.conditionType, list);
  }

  const effectiveByCondition: Record<string, PolicyRule> = {};
  const conflicts: ConflictResolution[] = [];
  let hasUnresolvedConflict = false;

  for (const [conditionType, group] of byCondition.entries()) {
    // Deterministic topological sort: Tier 0 < Tier 1 < Tier 2, then stricter effect, then newer effectiveDate, then ruleId
    const sorted = [...group].sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (EFFECT_SEVERITY[b.effect] !== EFFECT_SEVERITY[a.effect]) {
        return EFFECT_SEVERITY[b.effect] - EFFECT_SEVERITY[a.effect];
      }
      if (a.effectiveDate !== b.effectiveDate) {
        return b.effectiveDate.localeCompare(a.effectiveDate);
      }
      return a.ruleId.localeCompare(b.ruleId);
    });

    const winner = sorted[0]!;
    effectiveByCondition[conditionType] = winner;

    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i]!;
      const valuesDiffer =
        winner.effect !== loser.effect ||
        winner.thresholdMinor !== loser.thresholdMinor ||
        winner.valueString !== loser.valueString ||
        winner.valueNumber !== loser.valueNumber;

      if (!valuesDiffer) continue;

      const sameTierSameDate =
        winner.tier === loser.tier && winner.effectiveDate === loser.effectiveDate;

      // Cross-tier policy vs MSA conflicts (e.g. Vendor MSA vs Global Finance Policy) surface in the UI carousel
      const isPolicyVsMsaConflict = winner.tier === 1 && loser.tier === 2;
      const requiresHumanSignoff = sameTierSameDate || isPolicyVsMsaConflict;
      if (sameTierSameDate) {
        hasUnresolvedConflict = true;
      }

      const reason =
        winner.tier < loser.tier
          ? `${TIER_LABELS[winner.tier]} (${winner.sourceDoc}) supersedes ${TIER_LABELS[loser.tier]} (${loser.sourceDoc}) under Stratified DAG precedence.`
          : winner.effectiveDate !== loser.effectiveDate
            ? `Newer effective rule (${winner.effectiveDate}) supersedes older rule (${loser.effectiveDate}) within ${TIER_LABELS[winner.tier]}.`
            : `Tie within ${TIER_LABELS[winner.tier]} on ${winner.effectiveDate}: stricter control (${winner.effect}) applied conservatively pending human confirmation.`;

      conflicts.push({
        conditionType: winner.conditionType,
        winningRule: winner,
        overriddenRule: loser,
        tierEdge: `T${winner.tier} -> T${loser.tier}`,
        resolutionReason: reason,
        requiresHumanSignoff
      });
    }
  }

  return {
    activeRules,
    inactiveFutureRules,
    effectiveByCondition,
    conflicts,
    hasUnresolvedConflict,
    isAcyclic: true
  };
}
