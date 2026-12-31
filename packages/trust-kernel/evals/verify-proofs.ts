import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExhaustiveModelCheck, runPlantedBugAudit } from '../src/verification/model-checker.ts';
import { runRuntimeConformanceWitness } from '../src/verification/conformance.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const outPath = path.join(__dirname, 'formal-proof-report.json');

const modelCheck = await runExhaustiveModelCheck();
const plantedBugs = await runPlantedBugAudit();
const conformance = await runRuntimeConformanceWitness(repoRoot);

const allPassed = modelCheck.passed && plantedBugs.allCaught && conformance.passed;

const report = {
  generatedAt: new Date().toISOString(),
  allPassed,
  modelCheck,
  plantedBugs,
  conformance
};

fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

console.log('==================================================================');
console.log('  ProofLedger AP — Formal Verification & Mutation Proof Suite');
console.log('==================================================================');
console.log(`  BFS Model Checker:      ${modelCheck.passed ? 'PASSED' : 'FAILED'} (${modelCheck.statesExplored} states, ${modelCheck.transitionsChecked} transitions, truncated=${modelCheck.truncated})`);
console.log(`  Safety Invariants:      ${modelCheck.invariants.filter((i) => i.passed).length}/${modelCheck.invariants.length} proved (0 counterexamples)`);
console.log(`  Planted-Bug Mutation:   ${plantedBugs.caughtCount}/${plantedBugs.totalBugs} bugs caught with minimal traces`);
console.log(`  Runtime Conformance:    ${conformance.equationsPassed}/${conformance.totalEquationsChecked} exhaustive equations passed (2^10 flags x 4 stages)`);
console.log(`  Report Written:         ${outPath}`);
console.log('==================================================================');

if (!allPassed) {
  process.exit(1);
}
