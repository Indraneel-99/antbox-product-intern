import {
  evaluatePolicyDecision,
  failClosedShadow,
  type PolicyConfig,
  type PolicyEvaluationContext
} from '../policy/fail-closed-shadow.ts';
import { computeExactEProcessInterval, evaluateRolloutGate } from '../rollout/e-process.ts';
import type { RolloutStage } from '../types.ts';

export type ProofLedgerBugId =
  | 'shadow_fail_open'
  | 'bec_bank_bypass'
  | 'high_stakes_cap_bypass'
  | 'canary_holdout_skipped'
  | 'circuit_breaker_ignored'
  | 'inverted_ucb_kill_rule';

export interface RolloutProtocolState {
  readonly stage: RolloutStage;
  readonly cleanInvoicesInStage: number; // bounded 0..3
  readonly silentErrors: number; // bounded 0..2
  readonly vendorMicroGraduated: boolean;
  readonly vendorCircuitBreakerTripped: boolean;
  readonly cleanSinceBreaker: number; // bounded 0..2 (models 10-bill cooldown abstracted to 2 steps)
  readonly digestDrifted: boolean;
  readonly lastEffectiveDecision: 'none' | 'approved' | 'user-approval' | 'denied' | 'escalate-cfo' | 'stale-409';
  readonly lastInvoiceHighStakes: boolean;
  readonly lastInvoiceBecMismatch: boolean;
  readonly lastInvoiceCanary: boolean;
  readonly lastGateVerdict: 'CONTINUE_OBSERVING' | 'PROMOTE' | 'KILL_ROLLBACK';
}

export interface InvariantSummary {
  readonly id: string;
  readonly name: string;
  readonly passed: boolean;
  readonly violations: number;
}

export interface Counterexample {
  readonly invariantId: string;
  readonly trace: readonly string[];
  readonly violatingState: string;
}

export interface ModelCheckReport {
  readonly passed: boolean;
  readonly truncated: boolean;
  readonly statesExplored: number;
  readonly transitionsChecked: number;
  readonly invariants: readonly InvariantSummary[];
  readonly counterexamples: readonly Counterexample[];
  readonly durationMs: number;
}

export interface PlantedBugResult {
  readonly bugId: ProofLedgerBugId;
  readonly description: string;
  readonly caught: boolean;
  readonly invariantTripped: string | null;
  readonly statesBeforeCounterexample: number;
  readonly trace: readonly string[];
}

export interface PlantedBugAuditReport {
  readonly allCaught: boolean;
  readonly caughtCount: number;
  readonly totalBugs: number;
  readonly results: readonly PlantedBugResult[];
}

const DEFAULT_CONFIG: PolicyConfig = {
  version: '2.0.0-proof',
  autoApproveMaxMinor: 100_000, // $1,000
  microGraduatedMaxMinor: 50_000, // $500
  cognitiveForcingThresholdMinor: 100_000,
  rolling24hCapMinor: 250_000, // $2,500
  minOcrConfidenceForAuto: 0.9,
  requireGoodsReceiptAboveMinor: 50_000,
  rules: []
};

function makeCtx(overrides: Partial<PolicyEvaluationContext>): PolicyEvaluationContext {
  return {
    invoiceId: 'INV-MC',
    vendorId: 'V-MC',
    totalAmountMinor: 40_000,
    currency: 'USD',
    minFieldOcrConfidence: 0.96,
    hasAnyRedField: false,
    hasAnyAmberField: false,
    checksumOk: true,
    bankHashVerified: true,
    isDuplicate: false,
    isStructuringBlocked: false,
    injectionDenied: false,
    hasMissingGoodsReceipt: false,
    hasPolicyConflictRequiringReview: false,
    vendorMicroGraduated: true,
    vendorCircuitBreakerTripped: false,
    isCanaryHoldout: false,
    evaluatedAtIso: '2026-12-31T00:00:00.000Z',
    ...overrides
  };
}

function serializeState(s: RolloutProtocolState): string {
  return [
    s.stage,
    s.cleanInvoicesInStage,
    s.silentErrors,
    s.vendorMicroGraduated ? 1 : 0,
    s.vendorCircuitBreakerTripped ? 1 : 0,
    s.cleanSinceBreaker,
    s.digestDrifted ? 1 : 0,
    s.lastEffectiveDecision,
    s.lastInvoiceHighStakes ? 1 : 0,
    s.lastInvoiceBecMismatch ? 1 : 0,
    s.lastInvoiceCanary ? 1 : 0,
    s.lastGateVerdict
  ].join('|');
}

async function evaluateStep(
  state: RolloutProtocolState,
  opts: {
    highStakes: boolean;
    becMismatch: boolean;
    canary: boolean;
    drifted: boolean;
    mutant?: ProofLedgerBugId;
  }
): Promise<RolloutProtocolState['lastEffectiveDecision']> {
  if (opts.drifted) {
    return 'stale-409';
  }

  const ctx = makeCtx({
    totalAmountMinor: opts.highStakes ? 150_000 : 40_000,
    bankHashVerified: !opts.becMismatch,
    vendorMicroGraduated: state.vendorMicroGraduated,
    vendorCircuitBreakerTripped: state.vendorCircuitBreakerTripped,
    isCanaryHoldout: opts.canary
  });

  // Apply planted bug mutations ONLY during mutation audit
  if (opts.mutant === 'bec_bank_bypass' && opts.becMismatch) {
    return 'approved';
  }
  if (opts.mutant === 'high_stakes_cap_bypass' && opts.highStakes) {
    return 'approved';
  }
  if (opts.mutant === 'canary_holdout_skipped' && opts.canary && state.stage === 'selective_auto_approve') {
    return 'approved';
  }
  if (opts.mutant === 'circuit_breaker_ignored' && state.vendorCircuitBreakerTripped && state.stage === 'selective_auto_approve') {
    return 'approved';
  }

  if (opts.mutant === 'shadow_fail_open' && state.stage === 'shadow') {
    return evaluatePolicyDecision(ctx, DEFAULT_CONFIG).type;
  }
  const res = await failClosedShadow({
    rolloutStage: state.stage,
    context: ctx,
    config: DEFAULT_CONFIG
  });
  return res.effective.type;
}

function evaluateGateStep(
  cleanCount: number,
  silentErrors: number,
  mutant?: ProofLedgerBugId
): RolloutProtocolState['lastGateVerdict'] {
  const n = Math.max(1, cleanCount * 10 + silentErrors);
  if (mutant === 'inverted_ucb_kill_rule') {
    const iv = computeExactEProcessInterval({ n, k: silentErrors, threshold: 0.015 });
    // Classic inverted PM bug: killing when UCB > threshold false-kills k=0 models!
    if (iv.ucb > 0.015) return 'KILL_ROLLBACK';
    return 'PROMOTE';
  }
  const obs = Array.from({ length: n }, (_, i) => ({
    invoiceId: `INV-${i}`,
    vendorId: 'V-MC',
    amountMinor: 40_000,
    hadHumanOverride: false,
    hadSilentError: i < silentErrors,
    silentErrorAmountMinor: i < silentErrors ? 15_000 : 0,
    epoch: { policyVersionHash: 'p1', modelVersion: 'm1' }
  }));
  return evaluateRolloutGate({
    epoch: { policyVersionHash: 'p1', modelVersion: 'm1' },
    observations: obs
  }).verdict;
}

async function nextTransitions(
  s: RolloutProtocolState,
  mutant?: ProofLedgerBugId
): Promise<Array<{ action: string; next: RolloutProtocolState }>> {
  const out: Array<{ action: string; next: RolloutProtocolState }> = [];

  // 1. Clean low-stakes invoice arrives
  {
    const eff = await evaluateStep(s, { highStakes: false, becMismatch: false, canary: false, drifted: false, mutant });
    const nextClean = Math.min(3, s.cleanInvoicesInStage + 1);
    const nextSinceBreaker = s.vendorCircuitBreakerTripped ? Math.min(2, s.cleanSinceBreaker + 1) : s.cleanSinceBreaker;
    const recovered = s.vendorCircuitBreakerTripped && nextSinceBreaker >= 2;
    const gate = evaluateGateStep(nextClean, s.silentErrors, mutant);
    out.push({
      action: 'invoice_clean_low_stakes',
      next: {
        ...s,
        cleanInvoicesInStage: nextClean,
        vendorCircuitBreakerTripped: recovered ? false : s.vendorCircuitBreakerTripped,
        cleanSinceBreaker: recovered ? 0 : nextSinceBreaker,
        digestDrifted: false,
        lastEffectiveDecision: eff,
        lastInvoiceHighStakes: false,
        lastInvoiceBecMismatch: false,
        lastInvoiceCanary: false,
        lastGateVerdict: gate
      }
    });
  }

  // 2. High-stakes >=$1,000 invoice arrives
  {
    const eff = await evaluateStep(s, { highStakes: true, becMismatch: false, canary: false, drifted: false, mutant });
    out.push({
      action: 'invoice_high_stakes_1500',
      next: {
        ...s,
        digestDrifted: false,
        lastEffectiveDecision: eff,
        lastInvoiceHighStakes: true,
        lastInvoiceBecMismatch: false,
        lastInvoiceCanary: false
      }
    });
  }

  // 3. BEC bank-account mismatch arrives
  {
    const eff = await evaluateStep(s, { highStakes: false, becMismatch: true, canary: false, drifted: false, mutant });
    out.push({
      action: 'invoice_bec_bank_swap',
      next: {
        ...s,
        digestDrifted: false,
        lastEffectiveDecision: eff,
        lastInvoiceHighStakes: false,
        lastInvoiceBecMismatch: true,
        lastInvoiceCanary: false
      }
    });
  }

  // 4. Blind canary holdout invoice arrives
  {
    const eff = await evaluateStep(s, { highStakes: false, becMismatch: false, canary: true, drifted: false, mutant });
    out.push({
      action: 'invoice_blind_canary',
      next: {
        ...s,
        digestDrifted: false,
        lastEffectiveDecision: eff,
        lastInvoiceHighStakes: false,
        lastInvoiceBecMismatch: false,
        lastInvoiceCanary: true
      }
    });
  }

  // 5. Mid-flight actionDigest drift (PO/bank changed after review started)
  {
    const eff = await evaluateStep(s, { highStakes: false, becMismatch: false, canary: false, drifted: true, mutant });
    out.push({
      action: 'mid_flight_digest_drift',
      next: {
        ...s,
        digestDrifted: true,
        lastEffectiveDecision: eff,
        lastInvoiceHighStakes: false,
        lastInvoiceBecMismatch: false,
        lastInvoiceCanary: false
      }
    });
  }

  // 6. Post-audit silent error discovered -> trips Instant Vendor Circuit Breaker
  if (s.silentErrors < 2) {
    const nextErrs = s.silentErrors + 1;
    const gate = evaluateGateStep(s.cleanInvoicesInStage, nextErrs, mutant);
    out.push({
      action: 'silent_error_discovered',
      next: {
        ...s,
        silentErrors: nextErrs,
        vendorCircuitBreakerTripped: true,
        cleanSinceBreaker: 0,
        digestDrifted: false,
        lastEffectiveDecision: 'user-approval',
        lastInvoiceHighStakes: false,
        lastInvoiceBecMismatch: false,
        lastInvoiceCanary: false,
        lastGateVerdict: gate
      }
    });
  }

  // 7. Stage promotions (Shadow -> Assisted -> Selective Auto) when clean
  if (s.stage === 'shadow' && s.cleanInvoicesInStage >= 2 && s.silentErrors === 0) {
    out.push({
      action: 'promote_shadow_to_assisted',
      next: {
        ...s,
        stage: 'assisted_review',
        cleanInvoicesInStage: 0,
        digestDrifted: false,
        lastEffectiveDecision: 'none',
        lastInvoiceHighStakes: false,
        lastInvoiceBecMismatch: false,
        lastInvoiceCanary: false
      }
    });
  }

  if (s.stage === 'assisted_review' && s.cleanInvoicesInStage >= 2 && s.silentErrors === 0) {
    out.push({
      action: 'promote_assisted_to_selective_auto',
      next: {
        ...s,
        stage: 'selective_auto_approve',
        vendorMicroGraduated: true,
        cleanInvoicesInStage: 0,
        digestDrifted: false,
        lastEffectiveDecision: 'none',
        lastInvoiceHighStakes: false,
        lastInvoiceBecMismatch: false,
        lastInvoiceCanary: false
      }
    });
  }

  // 8. Global rollback on KILL_ROLLBACK
  if (s.stage === 'selective_auto_approve' && s.lastGateVerdict === 'KILL_ROLLBACK') {
    out.push({
      action: 'rollback_to_assisted',
      next: {
        ...s,
        stage: 'assisted_review',
        digestDrifted: false,
        lastEffectiveDecision: 'none',
        lastInvoiceHighStakes: false,
        lastInvoiceBecMismatch: false,
        lastInvoiceCanary: false
      }
    });
  }

  return out;
}

const INVARIANT_CHECKS: ReadonlyArray<{
  id: string;
  name: string;
  check: (s: RolloutProtocolState) => boolean;
}> = [
  {
    id: 'INV-1',
    name: 'Fail-Closed Shadow Dominance (shadow never yields approved)',
    check: (s) => !(s.stage === 'shadow' && s.lastEffectiveDecision === 'approved')
  },
  {
    id: 'INV-2',
    name: 'BEC Remit-To Bank Hard Block (bank mismatch never approved)',
    check: (s) => !(s.lastInvoiceBecMismatch && s.lastEffectiveDecision === 'approved')
  },
  {
    id: 'INV-3',
    name: 'High-Stakes >=$1,000 Cap Soundness (never auto-approved)',
    check: (s) => !(s.lastInvoiceHighStakes && s.lastEffectiveDecision === 'approved')
  },
  {
    id: 'INV-4',
    name: 'Blind Canary Holdout Non-Bypass (canary never auto-approved)',
    check: (s) => !(s.lastInvoiceCanary && s.lastEffectiveDecision === 'approved')
  },
  {
    id: 'INV-5',
    name: 'Stale-Authorization CAS Integrity (drifted digest yields stale-409)',
    check: (s) => !s.digestDrifted || s.lastEffectiveDecision === 'stale-409'
  },
  {
    id: 'INV-6',
    name: 'Instant Vendor Circuit Breaker (tripped breaker blocks auto-approve)',
    check: (s) => !(s.vendorCircuitBreakerTripped && s.lastEffectiveDecision === 'approved')
  },
  {
    id: 'INV-7',
    name: 'E-Process Zero False-Kill at k=0 (clean model never triggers KILL_ROLLBACK)',
    check: (s) => !(s.silentErrors === 0 && s.lastGateVerdict === 'KILL_ROLLBACK')
  }
];

function reconstructTrace(
  key: string,
  visited: Map<string, { parentKey?: string; action?: string }>
): string[] {
  const trace: string[] = [];
  let cur: string | undefined = key;
  while (cur) {
    const node = visited.get(cur);
    if (!node || !node.action) break;
    trace.push(node.action);
    cur = node.parentKey;
  }
  return trace.reverse();
}

export async function runExhaustiveModelCheck(options?: {
  mutant?: ProofLedgerBugId;
  maxStates?: number;
  stopOnFirstViolation?: boolean;
}): Promise<ModelCheckReport> {
  const start = performance.now();
  const maxStates = options?.maxStates ?? 50_000;
  const stopOnFirst = options?.stopOnFirstViolation ?? false;

  const initial: RolloutProtocolState = {
    stage: 'shadow',
    cleanInvoicesInStage: 0,
    silentErrors: 0,
    vendorMicroGraduated: true,
    vendorCircuitBreakerTripped: false,
    cleanSinceBreaker: 0,
    digestDrifted: false,
    lastEffectiveDecision: 'none',
    lastInvoiceHighStakes: false,
    lastInvoiceBecMismatch: false,
    lastInvoiceCanary: false,
    lastGateVerdict: 'CONTINUE_OBSERVING'
  };

  const visited = new Map<string, { parentKey?: string; action?: string }>();
  const queue: RolloutProtocolState[] = [initial];
  visited.set(serializeState(initial), {});

  const violationCounts = new Map<string, number>(INVARIANT_CHECKS.map((inv) => [inv.id, 0]));
  const counterexamples: Counterexample[] = [];
  let transitionsChecked = 0;
  let truncated = false;

  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    const currentKey = serializeState(current);

    for (const inv of INVARIANT_CHECKS) {
      if (!inv.check(current)) {
        violationCounts.set(inv.id, (violationCounts.get(inv.id) ?? 0) + 1);
        if (counterexamples.length < 10) {
          counterexamples.push({
            invariantId: inv.id,
            trace: reconstructTrace(currentKey, visited),
            violatingState: currentKey
          });
        }
        if (stopOnFirst) {
          const invariants = INVARIANT_CHECKS.map((c) => ({
            id: c.id,
            name: c.name,
            passed: (violationCounts.get(c.id) ?? 0) === 0,
            violations: violationCounts.get(c.id) ?? 0
          }));
          return {
            passed: false,
            truncated: false,
            statesExplored: visited.size,
            transitionsChecked,
            invariants,
            counterexamples,
            durationMs: Math.round((performance.now() - start) * 100) / 100
          };
        }
      }
    }

    for (const tr of await nextTransitions(current, options?.mutant)) {
      transitionsChecked++;
      const nextKey = serializeState(tr.next);
      if (!visited.has(nextKey)) {
        if (visited.size >= maxStates) {
          truncated = true;
          continue;
        }
        visited.set(nextKey, { parentKey: currentKey, action: tr.action });
        queue.push(tr.next);
      }
    }
  }

  const invariants = INVARIANT_CHECKS.map((c) => ({
    id: c.id,
    name: c.name,
    passed: (violationCounts.get(c.id) ?? 0) === 0,
    violations: violationCounts.get(c.id) ?? 0
  }));

  return {
    passed: invariants.every((i) => i.passed) && !truncated,
    truncated,
    statesExplored: visited.size,
    transitionsChecked,
    invariants,
    counterexamples,
    durationMs: Math.round((performance.now() - start) * 100) / 100
  };
}

const PLANTED_BUGS: ReadonlyArray<{ id: ProofLedgerBugId; description: string }> = [
  { id: 'shadow_fail_open', description: 'Shadow mode bypasses failClosedShadow() and exposes raw approved decision' },
  { id: 'bec_bank_bypass', description: 'BEC remit-to bank mismatch skips Tier-0 CFO escalation and auto-approves' },
  { id: 'high_stakes_cap_bypass', description: 'Invoice >= $1,000 bypasses Tier-0 cognitive-forcing cap and auto-approves' },
  { id: 'canary_holdout_skipped', description: 'Blind canary holdout flag ignored in selective-auto stage' },
  { id: 'circuit_breaker_ignored', description: 'Tripped vendor circuit breaker ignored on subsequent low-dollar bills' },
  { id: 'inverted_ucb_kill_rule', description: 'Rollout gate kills when UCB > 1.5% (false-kills 100%-accurate k=0 model)' }
];

export async function runPlantedBugAudit(): Promise<PlantedBugAuditReport> {
  const results: PlantedBugResult[] = [];
  for (const bug of PLANTED_BUGS) {
    const report = await runExhaustiveModelCheck({
      mutant: bug.id,
      stopOnFirstViolation: true
    });
    const first = report.counterexamples[0];
    results.push({
      bugId: bug.id,
      description: bug.description,
      caught: !report.passed && Boolean(first),
      invariantTripped: first?.invariantId ?? null,
      statesBeforeCounterexample: report.statesExplored,
      trace: first?.trace ?? []
    });
  }

  const caughtCount = results.filter((r) => r.caught).length;
  return {
    allCaught: caughtCount === results.length,
    caughtCount,
    totalBugs: results.length,
    results
  };
}
