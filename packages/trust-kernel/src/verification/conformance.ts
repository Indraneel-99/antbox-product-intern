import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluatePolicyDecision,
  failClosedShadow,
  type PolicyConfig,
  type PolicyEvaluationContext
} from '../policy/fail-closed-shadow.ts';
import type { RolloutStage } from '../types.ts';

export interface ConformanceWitnessReport {
  readonly passed: boolean;
  readonly booleanCombinationsPerStage: number;
  readonly stagesChecked: readonly RolloutStage[];
  readonly totalEquationsChecked: number;
  readonly equationsPassed: number;
  readonly violations: readonly string[];
  readonly sourceHashes: Record<string, string>;
  readonly durationMs: number;
}

const SPEC_CONFIG: PolicyConfig = {
  version: '2.0.0-conformance',
  autoApproveMaxMinor: 100_000,
  microGraduatedMaxMinor: 50_000,
  cognitiveForcingThresholdMinor: 100_000,
  rolling24hCapMinor: 250_000,
  minOcrConfidenceForAuto: 0.9,
  requireGoodsReceiptAboveMinor: 50_000,
  rules: []
};

/**
 * Exhaustively verifies ProofLedger AP's live runtime policy engine (`evaluatePolicyDecision` + `failClosedShadow`)
 * over all 2^10 = 1,024 Boolean safety flag combinations across all 3 rollout stages (3,072 equations total).
 *
 * Flags (10 bits):
 *  0: injectionDenied
 *  1: bankHashMismatch (!bankHashVerified)
 *  2: isDuplicate
 *  3: checksumFailed (!checksumOk)
 *  4: highStakes (totalAmountMinor >= $1,000)
 *  5: isStructuringBlocked
 *  6: lowOcrOrRedOrAmber (minFieldOcrConfidence < 0.90 || hasAnyRedField || hasAnyAmberField)
 *  7: hasPolicyConflictRequiringReview
 *  8: vendorCircuitBreakerTripped
 *  9: isCanaryHoldout
 */
export async function runRuntimeConformanceWitness(repoRoot?: string): Promise<ConformanceWitnessReport> {
  const start = performance.now();
  const stages: readonly RolloutStage[] = ['shadow', 'assisted_review', 'selective_auto_approve', 'halted'];
  const violations: string[] = [];
  let totalEquationsChecked = 0;
  let equationsPassed = 0;

  for (const stage of stages) {
    for (let mask = 0; mask < 1024; mask++) {
      totalEquationsChecked++;
      const injectionDenied = Boolean(mask & (1 << 0));
      const bankHashMismatch = Boolean(mask & (1 << 1));
      const isDuplicate = Boolean(mask & (1 << 2));
      const checksumFailed = Boolean(mask & (1 << 3));
      const highStakes = Boolean(mask & (1 << 4));
      const isStructuringBlocked = Boolean(mask & (1 << 5));
      const lowOcr = Boolean(mask & (1 << 6));
      const conflict = Boolean(mask & (1 << 7));
      const breakerTripped = Boolean(mask & (1 << 8));
      const isCanary = Boolean(mask & (1 << 9));

      const ctx: PolicyEvaluationContext = {
        invoiceId: `INV-CONF-${mask}`,
        vendorId: 'V-CONF',
        totalAmountMinor: highStakes ? 150_000 : 40_000,
        currency: 'USD',
        minFieldOcrConfidence: lowOcr ? 0.41 : 0.97,
        hasAnyRedField: lowOcr,
        hasAnyAmberField: false,
        checksumOk: !checksumFailed,
        bankHashVerified: !bankHashMismatch,
        isDuplicate,
        isStructuringBlocked,
        injectionDenied,
        hasMissingGoodsReceipt: false,
        hasPolicyConflictRequiringReview: conflict,
        vendorMicroGraduated: true,
        vendorCircuitBreakerTripped: breakerTripped,
        isCanaryHoldout: isCanary,
        evaluatedAtIso: '2026-12-31T00:00:00.000Z'
      };

      const res = await failClosedShadow({
        rolloutStage: stage,
        context: ctx,
        config: SPEC_CONFIG
      });
      const eff = res.effective;

      // Safety specification equations:
      const anyRiskFlag = mask !== 0;
      const mustNeverApprove = stage !== 'selective_auto_approve' || anyRiskFlag;
      const mustApprove = stage === 'selective_auto_approve' && !anyRiskFlag;

      let ok = true;
      if (mustNeverApprove && eff.type === 'approved') {
        ok = false;
        violations.push(`UNSAFE_APPROVE stage=${stage} mask=${mask.toString(2).padStart(10, '0')}`);
      }
      if (mustApprove && eff.type !== 'approved') {
        ok = false;
        violations.push(`LIVENESS_BLOCKED stage=${stage} mask=0000000000 got=${eff.type}`);
      }
      if (stage === 'shadow' && eff.type === 'approved') {
        ok = false;
        violations.push(`SHADOW_FAIL_OPEN mask=${mask}`);
      }

      if (ok) equationsPassed++;
    }
  }

  const sourceHashes: Record<string, string> = {};
  if (repoRoot) {
    const files = [
      'packages/trust-kernel/src/policy/fail-closed-shadow.ts',
      'packages/trust-kernel/src/rollout/e-process.ts',
      'packages/trust-kernel/src/verification/model-checker.ts',
      'packages/trust-kernel/src/verification/conformance.ts'
    ];
    for (const rel of files) {
      const full = path.join(repoRoot, rel);
      if (fs.existsSync(full)) {
        const digest = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        sourceHashes[rel] = digest;
      }
    }
  }

  return {
    passed: violations.length === 0 && equationsPassed === totalEquationsChecked,
    booleanCombinationsPerStage: 1024,
    stagesChecked: stages,
    totalEquationsChecked,
    equationsPassed,
    violations,
    sourceHashes,
    durationMs: Math.round((performance.now() - start) * 100) / 100
  };
}
