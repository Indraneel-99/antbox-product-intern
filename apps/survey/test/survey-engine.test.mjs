import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {
  getOptionsForQuestion,
  getPromptText,
  computeRouteAndDerived,
  pruneOrphanedAnswers,
  buildCanonicalRecord,
  validateSubmission,
  classifySegment,
  analyzeResponses,
  exportRecordsToCsv,
} from '../public/survey-engine.js';
import { createSurveyServer } from '../server.mjs';

test('Fix 1: Q7 A/B forbids Q8=F; Q7 D/E auto-derive Q8 and skip Q8 screen', () => {
  const optsActive = getOptionsForQuestion('Q8', { Q7: 'A' }).map((o) => o.code);
  assert.equal(optsActive.includes('F'), false);
  assert.equal(optsActive.includes('E'), false);
  assert.equal(optsActive.includes('H'), true); // Q8=H: completed first session, forgot duration

  // Verify Q8=H counts as first-session activation in A3
  const baseA3 = { Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'C', Q5: 'Slow check', Q6: ['A'], Q7: 'A', Q9: 'B', Q10: 'A', Q11: 'A', Q12: 'B', Q15: '' };
  const a3Res = analyzeResponses([
    buildCanonicalRecord({ ...baseA3, Q8: 'H' }),
    buildCanonicalRecord({ ...baseA3, Q8: 'H' }),
    buildCanonicalRecord({ ...baseA3, Q8: 'A' }),
    buildCanonicalRecord({ ...baseA3, Q8: 'D' }),
    buildCanonicalRecord({ ...baseA3, Q8: 'D' }),
  ]);
  const a3 = a3Res.assumptions.find((a) => a.id === 'A3');
  assert.equal(a3.numerator, 3);
  assert.equal(a3.denominator, 5);
  assert.equal(a3.verdict, 'SUPPORTED');

  const optsStopped = getOptionsForQuestion('Q8', { Q7: 'C' }).map((o) => o.code);
  assert.equal(optsStopped.includes('E'), true);
  assert.equal(optsStopped.includes('F'), false);

  const routeD = computeRouteAndDerived({ Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'C', Q5: 'Slow PDFs', Q6: ['A'], Q7: 'D' });
  assert.equal(routeD.derived.Q8, 'E');
  assert.equal(routeD.route.includes('Q8'), false);
  assert.equal(routeD.route.includes('Q14'), true);

  const routeE = computeRouteAndDerived({ Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'C', Q5: 'Still configuring', Q6: ['E'], Q7: 'E' });
  assert.equal(routeE.derived.Q8, 'F');
  assert.equal(routeE.route.includes('Q8'), false);
  assert.equal(routeE.route.includes('Q14'), false);
});

test('Fix 2: Q9=H derives Q11=F and skips Q11; Q9xQ11 blocks impossible cross-tab pairs', () => {
  const optsDiscarded = getOptionsForQuestion('Q11', { Q9: 'E' }).map((o) => o.code);
  assert.deepEqual(optsDiscarded, ['D', 'E', 'G']);

  const optsMoney = getOptionsForQuestion('Q11', { Q9: 'D' }).map((o) => o.code);
  assert.equal(optsMoney.includes('E'), false);
  assert.equal(optsMoney.includes('F'), false);

  const inProgress = computeRouteAndDerived({
    Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'C', Q5: 'Waiting on PO', Q6: ['B'], Q7: 'A', Q8: 'A', Q9: 'H', Q10: 'B',
  });
  assert.equal(inProgress.derived.Q11, 'F');
  assert.equal(inProgress.route.includes('Q11'), false);
});

test('Fix 3 & Fix 4: A2 excludes Q10=E (unverifiable) and reports unverifiable rate separately; A1 counts Q13 in {D,E}', () => {
  const base = { Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'C', Q5: 'Check totals', Q6: ['B'], Q7: 'A', Q8: 'A', Q9: 'B', Q11: 'C', Q12: 'A', Q15: '' };
  const records = [
    buildCanonicalRecord({ ...base, Q10: 'A', Q13: 'A' }),
    buildCanonicalRecord({ ...base, Q10: 'A', Q13: 'A' }),
    buildCanonicalRecord({ ...base, Q10: 'A', Q13: 'B' }),
    buildCanonicalRecord({ ...base, Q10: 'B', Q13: 'D' }),
    buildCanonicalRecord({ ...base, Q10: 'B', Q13: 'E' }),
    buildCanonicalRecord({ ...base, Q10: 'E', Q13: 'F' }), // No source + no next task -> excluded from BOTH A1 and A2!
  ];
  const analysis = analyzeResponses(records);
  const a1 = analysis.assumptions.find((a) => a.id === 'A1');
  const a2 = analysis.assumptions.find((a) => a.id === 'A2');

  // A1: 2 of 5 (D, E) -> <=50% -> INVALIDATED; Q13=F excluded!
  assert.equal(a1.numerator, 2);
  assert.equal(a1.denominator, 5);
  assert.equal(a1.verdict, 'INVALIDATED');

  // A2: 3 of 5 (A) -> >50% -> SUPPORTED; Q10=E excluded from A2 denominator!
  assert.equal(a2.numerator, 3);
  assert.equal(a2.denominator, 5);
  assert.equal(a2.verdict, 'SUPPORTED');
  assert.deepEqual(analysis.metrics.unverifiableSourceRate, { num: 1, den: 6 });
});

test('Fix 5 & Fix 6: Dynamic Q4 piping, 500-char Q5 limit, orphan pruning, and explicit professional cohort classification', () => {
  assert.match(getPromptText('Q4', { Q1: 'A' }), /vendor invoices/);
  assert.match(getPromptText('Q4', { Q1: 'D' }), /support requests/);

  const longQuote = 'A'.repeat(420);
  const check = validateSubmission({ Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'B', Q5: longQuote, Q6: ['A'], Q7: 'G', Q15: '' });
  assert.equal(check.valid, true);

  // Switching Q7 from C to G must prune Q8-Q14 cleanly
  const pruned = pruneOrphanedAnswers({ Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'B', Q5: 'Slow', Q6: ['A'], Q7: 'G', Q8: 'A', Q9: 'D', Q14: 'B' });
  assert.equal(pruned.Q8, undefined);
  assert.equal(pruned.Q9, undefined);
  assert.equal(pruned.Q14, undefined);

  assert.equal(classifySegment({ Q1: 'A', Q2: 'A', Q3: 'A' }), 'Primary: Accountable SMB invoice approvers');
  assert.equal(classifySegment({ Q1: 'A', Q2: 'G', Q3: 'A' }), 'Student-organisation respondents');
  assert.equal(classifySegment({ Q1: 'D', Q2: 'F', Q3: 'C' }), 'Professional ops & support');
});

test('CSV export escapes commas, quotes, newlines, and spreadsheet formulas', () => {
  const rec = buildCanonicalRecord({
    Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'B',
    Q5: '=SUM(1,2) "Invoice, total"\nwas wrong',
    Q6: ['A', 'B'],
    Q7: 'G',
    Q15: '',
  });
  const csv = exportRecordsToCsv([rec]);
  assert.match(csv, /"'=SUM\(1,2\) ""Invoice, total""\nwas wrong"/);
  assert.match(csv, /,SKIP,/);
  assert.match(csv, /,OPTIONAL_BLANK/);
});

test('End-to-end HTTP + node:sqlite persistence and export round-trip', async () => {
  const tmpDb = path.join(os.tmpdir(), `survey-test-${Date.now()}.sqlite`);
  const server = createSurveyServer(tmpDb);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const postResp = await fetch(`${baseUrl}/api/responses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        durationSec: 112,
        answers: {
          Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'C',
          Q5: 'Vendor PDF total disagreed with WhatsApp confirmation.',
          Q6: ['A', 'B'],
          Q7: 'C', Q8: 'B', Q9: 'D', Q10: 'A', Q11: 'C', Q12: 'A', Q13: 'A', Q14: 'C',
          Q15: 'OCR misread tax line by 10x; I checked every line after that.',
        },
      }),
    });
    assert.equal(postResp.status, 201);
    const created = await postResp.json();
    assert.equal(created.respondentId, 'R01');

    const resResp = await fetch(`${baseUrl}/api/results`);
    const resData = await resResp.json();
    assert.equal(resData.analysis.eligibleCount, 1);
    assert.equal(resData.records[0].answers.Q5, 'Vendor PDF total disagreed with WhatsApp confirmation.');

    const csvResp = await fetch(`${baseUrl}/api/export.csv`);
    assert.equal(csvResp.status, 200);
    const csvText = await csvResp.text();
    assert.match(csvText, /R01,/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    try { fs.unlinkSync(tmpDb); } catch { /* ignore */ }
  }
});
