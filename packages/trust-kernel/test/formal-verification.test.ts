import { describe, expect, it } from 'vitest';
import { runExhaustiveModelCheck, runPlantedBugAudit } from '../src/verification/model-checker.ts';
import { runRuntimeConformanceWitness } from '../src/verification/conformance.ts';

describe('Formal Verification Suite (BFS Model Checker + Planted-Bug Audit + Runtime Conformance)', () => {
  it('exhaustively explores the rollout & payout state space with 0 invariant violations', async () => {
    const report = await runExhaustiveModelCheck();
    expect(report.truncated).toBe(false);
    expect(report.passed).toBe(true);
    expect(report.statesExplored).toBeGreaterThan(100);
    expect(report.counterexamples).toHaveLength(0);
    for (const inv of report.invariants) {
      expect(inv.passed).toBe(true);
      expect(inv.violations).toBe(0);
    }
  });

  it('catches 6/6 intentionally planted protocol bugs with minimal counterexample traces', async () => {
    const audit = await runPlantedBugAudit();
    expect(audit.allCaught).toBe(true);
    expect(audit.caughtCount).toBe(6);
    for (const r of audit.results) {
      expect(r.caught).toBe(true);
      expect(r.trace.length).toBeGreaterThan(0);
    }
  });

  it('passes all 4,096 exhaustive proof-to-runtime conformance equations (2^10 safety flags x 4 stages)', async () => {
    const witness = await runRuntimeConformanceWitness();
    expect(witness.passed).toBe(true);
    expect(witness.totalEquationsChecked).toBe(4096);
    expect(witness.equationsPassed).toBe(4096);
    expect(witness.violations).toHaveLength(0);
  });
});
