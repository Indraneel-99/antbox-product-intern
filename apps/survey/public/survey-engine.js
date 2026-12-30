// Isomorphic 25/25 Survey Engine — Part A: Real User Research (AntBox Week-3 AI Trust Cliff)
// Runs identically in Browser ES Modules and Node.js 26+ tests/server.

export const SURVEY_VERSION = '2.1.0-astra-final-locked';

export const WORKFLOW_UNITS = {
  A: 'vendor invoices',
  B: 'expense or reimbursement claims',
  C: 'transactions reconciled',
  D: 'support requests',
  E: 'individual records or requests',
  F: 'individual registrations or cases',
  G: 'separate work items of the same kind',
};

export const ASSUMPTIONS = [
  {
    id: 'A1',
    title: 'One discovered mistake usually stops reuse of that AI tool',
    priorBelief: 'Most people who confirm a substantive AI mistake stop using that AI tool on their next comparable task.',
    ruleText: 'Supported if Q13 in {D, E} > 50% of eligible (Q12=A and Q13 in {A..E}); invalidated if <= 50% (2*num <= den, min n=5).',
  },
  {
    id: 'A2',
    title: 'Exhaustive verification is the dominant review behavior',
    priorBelief: 'Most people who receive an AI result with an inspectable source independently check every substantive detail.',
    ruleText: 'Supported if Q10=A > 50% of eligible (Q10 in {A..D}, excluding unverifiable Q10=E); invalidated if <= 50% (min n=5).',
  },
  {
    id: 'A3',
    title: 'Most AI trials deliver value in the first session',
    priorBelief: 'Most people trying an AI tool for repetitive work complete a real task during their first session.',
    ruleText: 'Supported if Q8 in {A, B, C, H} > 50% of eligible (Q7 in {A..E} and Q8 in {A..F, H}); invalidated if <= 50% (min n=5).',
  },
  {
    id: 'A4',
    title: 'AI-assisted work usually stays inside the organisation',
    priorBelief: 'Most used AI results remain at the private-draft or internal-workflow stage rather than external or binding actions.',
    ruleText: 'Supported if Q9 in {A, B} > 50% of eligible (Q9 in {A, B, C, D}); invalidated if <= 50% (min n=5).',
  },
];

export const QUESTION_ORDER = [
  'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7',
  'Q8', 'Q9', 'Q10', 'Q11', 'Q12', 'Q13', 'Q14', 'Q15',
];

export const QUESTIONS = {
  Q1: {
    id: 'Q1',
    section: 'Your recent work',
    type: 'single',
    required: true,
    shuffleRange: [0, 6], // Shuffle A-G, pin H last
    prompt: 'In the past 30 days, which of these recurring tasks did you handle most recently?',
    helper: 'If several apply, pick the one you worked on last.',
    options: [
      { code: 'A', label: 'Checking or processing vendor invoices' },
      { code: 'B', label: 'Handling expenses or reimbursements' },
      { code: 'C', label: 'Reconciling payments or financial records' },
      { code: 'D', label: 'Handling customer or support requests' },
      { code: 'E', label: 'Updating records, applications, or admin requests' },
      { code: 'F', label: 'Managing event registrations, placements, or club activities' },
      { code: 'G', label: 'Another recurring operational task' },
      { code: 'H', label: "I haven't handled any recurring task in the past 30 days" },
    ],
  },
  Q2: {
    id: 'Q2',
    section: 'Your recent work',
    type: 'single',
    required: true,
    prompt: 'Where did you do that task?',
    helper: '',
    options: [
      { code: 'A', label: 'Business (1–50 employees)' },
      { code: 'B', label: 'Business (51–250 employees)' },
      { code: 'C', label: 'Business (251+ employees)' },
      { code: 'D', label: 'Business (unsure of size)' },
      { code: 'E', label: 'Self-employed or freelance' },
      { code: 'F', label: 'Government, nonprofit, or school staff' },
      { code: 'G', label: 'Student club, fest, or placement team' },
      { code: 'H', label: 'Another setting' },
      { code: 'I', label: 'Prefer not to say' },
    ],
  },
  Q3: {
    id: 'Q3',
    section: 'Your recent work',
    type: 'single',
    required: true,
    prompt: 'For that task, what was the highest level of responsibility you personally had?',
    helper: '',
    options: [
      { code: 'A', label: 'I could give final approval or authorise the action myself' },
      { code: 'B', label: 'I shared final approval with someone else' },
      { code: 'C', label: 'I reviewed or recommended it, while someone else gave final approval' },
      { code: 'D', label: 'I prepared or entered the details for someone else' },
      { code: 'E', label: 'I handled it independently and no approval was needed' },
      { code: 'F', label: 'Another arrangement' },
      { code: 'G', label: "I'm not sure" },
    ],
  },
  Q4: {
    id: 'Q4',
    section: 'Your recent work',
    type: 'single',
    required: true,
    prompt: (answers) => {
      const unit = WORKFLOW_UNITS[answers.Q1] || 'separate work items';
      return `In the last 7 days, how many individual ${unit} did you handle for this task?`;
    },
    helper: 'Count each item once, even if you worked on it several times.',
    options: [
      { code: 'A', label: '0' },
      { code: 'B', label: '1–5' },
      { code: 'C', label: '6–20' },
      { code: 'D', label: '21–50' },
      { code: 'E', label: '51–150' },
      { code: 'F', label: '151 or more' },
      { code: 'G', label: "I don't know" },
    ],
  },
  Q5: {
    id: 'Q5',
    section: 'What slowed you down',
    type: 'text',
    required: true,
    maxLength: 500,
    softCounterAt: 350,
    prompt: 'Think about the last time you worked on this task. Which step, if any, slowed you down the most?',
    helper: 'One short sentence about what happened. If everything went smoothly, write "None". Leave out names or confidential details.',
    placeholder: 'Type one short sentence...',
  },
  Q6: {
    id: 'Q6',
    section: 'What slowed you down',
    type: 'multi',
    required: true,
    shuffleRange: [0, 3], // Shuffle A-D, pin E and F last
    exclusiveCodes: ['E', 'F'],
    prompt: 'During the past 30 days, which of these happened while you were doing this task?',
    helper: 'Select all that actually happened.',
    options: [
      { code: 'A', label: 'Information I needed was missing, unclear, or hard to read' },
      { code: 'B', label: 'Two or more sources gave different details about the same item' },
      { code: 'C', label: 'I had to ask someone to clarify information' },
      { code: 'D', label: 'I had to correct details that had already been entered' },
      { code: 'E', label: 'None of these happened' },
      { code: 'F', label: "I can't remember" },
    ],
  },
  Q7: {
    id: 'Q7',
    section: 'Software and AI tools',
    type: 'single',
    required: true,
    prompt: 'For this task, which best describes your experience with AI tools in the past 90 days?',
    helper: 'Include chatbots, AI document readers, or AI built into software. If you tried several, answer about the one you started trying most recently.',
    options: [
      { code: 'A', label: 'Still use it at least weekly' },
      { code: 'B', label: 'Still use it occasionally (less than weekly or monthly)' },
      { code: 'C', label: 'Used it on real work, but have since stopped' },
      { code: 'D', label: 'Tried setup or testing, stopped before any real-work result' },
      { code: 'E', label: "Still trying it — haven't received a real-work result yet" },
      { code: 'F', label: 'Last used or tried AI for this task over 90 days ago' },
      { code: 'G', label: "Never tried AI for this task" },
      { code: 'H', label: "Not sure whether the software used AI" },
    ],
  },
  Q8: {
    id: 'Q8',
    section: 'First session',
    type: 'single',
    required: true,
    prompt: 'When you first tried that AI tool for this task, what happened during your first session?',
    helper: 'A real task means work you actually needed to finish. Count from opening the tool to finishing that work.',
    getOptions: (answers) => {
      const base = [
        { code: 'A', label: 'Completed a real task in under 5 minutes' },
        { code: 'B', label: 'Completed a real task in 5 to under 15 minutes' },
        { code: 'C', label: 'Completed a real task in 15 minutes or more' },
        { code: 'H', label: "Completed a real task in my first session, but I don't remember how long it took" },
        { code: 'D', label: 'Completed my first real task in a later session' },
      ];
      if (answers.Q7 === 'C') {
        base.push({
          code: 'E',
          label: 'Got an output on real work, but never finished a full task with it before stopping',
        });
      }
      base.push({ code: 'G', label: "I can't remember whether I completed one in that session" });
      return base;
    },
  },
  Q9: {
    id: 'Q9',
    section: 'Latest AI result',
    contextBanner: 'Think about the latest real result you received from that AI tool for this task.',
    type: 'single',
    required: true,
    prompt: 'How far did that result get, including any changes you made to it?',
    helper: 'Choose the furthest stage it reached.',
    options: [
      { code: 'A', label: 'Used only as a private draft or reference' },
      { code: 'B', label: 'Went into an internal record, tracker, or team workflow' },
      { code: 'C', label: 'Sent to someone outside the organisation' },
      { code: 'D', label: 'Used to pay money, issue a refund, submit an official filing, or make a binding commitment' },
      { code: 'E', label: 'Discarded it without using it' },
      { code: 'H', label: "Still in progress — I haven't finished with it yet" },
      { code: 'F', label: 'Reached another stage' },
      { code: 'G', label: "I don't know what happened to it" },
    ],
  },
  Q10: {
    id: 'Q10',
    section: 'Latest AI result',
    contextBanner: 'Think about the latest real result you received from that AI tool for this task.',
    type: 'single',
    required: true,
    prompt: 'How much of that AI result did you personally check against the original information or another source?',
    helper: 'Key details include things like amounts, dates, names, and applicable rules.',
    options: [
      { code: 'A', label: 'Every key detail' },
      { code: 'B', label: 'Some key details, but not all' },
      { code: 'C', label: 'Read it through without checking the original source' },
      { code: 'D', label: "Didn't review it myself" },
      { code: 'E', label: "Couldn't check it because the original source wasn't available" },
      { code: 'F', label: "I can't remember" },
    ],
  },
  Q11: {
    id: 'Q11',
    section: 'Latest AI result',
    contextBanner: 'Think about the latest real result you received from that AI tool for this task.',
    type: 'single',
    required: true,
    prompt: 'What did you do with that AI result before you finished working on it?',
    helper: 'If you made multiple changes, pick the furthest option down (A–D).',
    getOptions: (answers) => {
      if (answers.Q9 === 'E') {
        return [
          { code: 'D', label: 'Replaced most or all of it with my own work' },
          { code: 'E', label: "Discarded it and didn't use a replacement" },
          { code: 'G', label: "I can't remember" },
        ];
      }
      const all = [
        { code: 'A', label: 'Kept it unchanged' },
        { code: 'B', label: 'Changed only wording, formatting, or layout' },
        { code: 'C', label: 'Corrected one or more facts, amounts, dates, or decisions' },
        { code: 'D', label: 'Replaced most or all of it with my own work' },
      ];
      if (answers.Q9 !== 'C' && answers.Q9 !== 'D') {
        all.push({ code: 'E', label: "Discarded it and didn't use a replacement" });
        all.push({ code: 'F', label: "Haven't finished dealing with it yet" });
      }
      all.push({ code: 'G', label: "I can't remember" });
      return all;
    },
  },
  Q12: {
    id: 'Q12',
    section: 'Mistakes and recovery',
    type: 'single',
    required: true,
    prompt: 'In the past 90 days, did you catch a wrong number, date, fact, or decision from that AI tool?',
    helper: 'Only pick Yes if you confirmed it was actually wrong — not just wording you disliked.',
    options: [
      { code: 'A', label: 'Yes' },
      { code: 'B', label: 'No' },
      { code: 'C', label: "Suspected a mistake, but couldn't confirm it" },
      { code: 'D', label: "I can't remember" },
    ],
  },
  Q13: {
    id: 'Q13',
    section: 'Mistakes and recovery',
    type: 'single',
    required: true,
    prompt: 'Think about the most recent confirmed mistake. What did you do the next time a similar task came up?',
    helper: '',
    options: [
      { code: 'A', label: 'Used the same AI tool and checked more than before' },
      { code: 'B', label: 'Used the same AI tool and checked about as much as before' },
      { code: 'C', label: 'Used the same AI tool and checked less than before' },
      { code: 'D', label: 'Used a different AI tool' },
      { code: 'E', label: 'Completed the task without AI' },
      { code: 'F', label: "I haven't personally handled a similar task since" },
      { code: 'H', label: "I can't remember" },
    ],
  },
  Q14: {
    id: 'Q14',
    section: 'Why you stopped',
    type: 'single',
    required: true,
    shuffleRange: [0, 6], // Shuffle A-G, pin H and I last
    prompt: 'What was the main reason you stopped using or trying that AI tool for this task?',
    helper: 'If several things contributed, pick the one that mattered most.',
    options: [
      { code: 'A', label: 'Getting it ready took too much work' },
      { code: 'B', label: "Results weren't accurate enough" },
      { code: 'C', label: 'Checking or fixing its results took too much time' },
      { code: 'D', label: "Didn't fit the files or software I already use" },
      { code: 'E', label: 'Cost, access, or team rules blocked continued use' },
      { code: 'F', label: 'Found another approach that worked better for me' },
      { code: 'G', label: 'No longer needed to do this task' },
      { code: 'H', label: 'Another reason' },
      { code: 'I', label: "I can't remember" },
    ],
  },
  Q15: {
    id: 'Q15',
    section: 'Final detail (optional)',
    type: 'text',
    required: false,
    maxLength: 600,
    softCounterAt: 350,
    prompt: 'Optional — What happened, and what did you do next?',
    helper: (answers) => {
      let lead = 'Think about the last time you handled this task. How did you get it done, and what tools, if any, did you use?';
      if (answers.Q12 === 'A') {
        lead = 'Think about the most recent AI mistake you confirmed.';
      } else if (answers.Q7 === 'C' || answers.Q7 === 'D') {
        lead = 'Think about the last time you tried that tool before stopping.';
      } else if (Array.isArray(answers.Q6) && answers.Q6.includes('B')) {
        lead = 'Think about the last time two sources disagreed.';
      } else if (Array.isArray(answers.Q6) && answers.Q6.includes('A')) {
        lead = 'Think about the last time information was missing or unclear.';
      }
      return `${lead} One or two short sentences are enough — leave out names or confidential details.`;
    },
    placeholder: 'Optional — share a short example, or leave blank to finish.',
  },
};

export function getOptionsForQuestion(questionId, answers = {}) {
  const q = QUESTIONS[questionId];
  if (!q) return [];
  if (typeof q.getOptions === 'function') return q.getOptions(answers);
  return q.options || [];
}

export function getPromptText(questionId, answers = {}) {
  const q = QUESTIONS[questionId];
  if (!q) return '';
  return typeof q.prompt === 'function' ? q.prompt(answers) : q.prompt;
}

export function getHelperText(questionId, answers = {}) {
  const q = QUESTIONS[questionId];
  if (!q) return '';
  return typeof q.helper === 'function' ? q.helper(answers) : (q.helper || '');
}

/**
 * Computes exact visible route of question IDs given current answers,
 * plus any DERIVED answers (Q8=E for Q7=D, Q8=F for Q7=E, Q11=F for Q9=H).
 */
export function computeRouteAndDerived(answers = {}) {
  const route = ['Q1'];
  const derived = {};

  if (!answers.Q1) return { route, derived, ineligible: false };
  if (answers.Q1 === 'H') return { route, derived, ineligible: true };

  route.push('Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7');

  const q7 = answers.Q7;
  if (!q7) return { route, derived, ineligible: false };

  if (q7 === 'F' || q7 === 'G' || q7 === 'H') {
    route.push('Q15');
    return { route, derived, ineligible: false };
  }

  if (q7 === 'D') {
    derived.Q8 = 'E';
    route.push('Q14', 'Q15');
    return { route, derived, ineligible: false };
  }

  if (q7 === 'E') {
    derived.Q8 = 'F';
    route.push('Q15');
    return { route, derived, ineligible: false };
  }

  // Q7 in {A, B, C}
  route.push('Q8', 'Q9', 'Q10');

  if (answers.Q9 === 'H') {
    derived.Q11 = 'F';
  } else {
    route.push('Q11');
  }

  route.push('Q12');

  if (answers.Q12 === 'A') {
    route.push('Q13');
  }

  if (q7 === 'C') {
    route.push('Q14');
  }

  route.push('Q15');
  return { route, derived, ineligible: false };
}

/**
 * Clears any stored answers that became ineligible or invalid after back-navigation edits.
 */
export function pruneOrphanedAnswers(answers = {}) {
  const clean = { ...answers };
  const { route } = computeRouteAndDerived(clean);
  const allowedSet = new Set(route);

  for (const key of Object.keys(clean)) {
    if (!allowedSet.has(key)) {
      delete clean[key];
      continue;
    }
    const q = QUESTIONS[key];
    if (!q) continue;
    if (q.type === 'single') {
      const validCodes = new Set(getOptionsForQuestion(key, clean).map((o) => o.code));
      if (clean[key] && !validCodes.has(clean[key])) {
        delete clean[key];
      }
    }
  }
  return clean;
}

/**
 * Builds canonical submission payload separating SKIP, UNKNOWN, OPTIONAL_BLANK, DERIVED.
 */
export function buildCanonicalRecord(rawAnswers = {}, meta = {}) {
  const pruned = pruneOrphanedAnswers(rawAnswers);
  const { route, derived, ineligible } = computeRouteAndDerived(pruned);
  const visibleSet = new Set(route);

  const UNKNOWN_CODES = {
    Q2: new Set(['I']),
    Q3: new Set(['G']),
    Q4: new Set(['G']),
    Q6: new Set(['F']),
    Q7: new Set(['H']),
    Q8: new Set(['G']),
    Q9: new Set(['G']),
    Q10: new Set(['F']),
    Q11: new Set(['G']),
    Q12: new Set(['D']),
    Q13: new Set(['H']),
    Q14: new Set(['I']),
  };

  const answers = {};
  const states = {};

  for (const qid of QUESTION_ORDER) {
    if (Object.prototype.hasOwnProperty.call(derived, qid)) {
      answers[qid] = derived[qid];
      states[qid] = 'DERIVED';
      continue;
    }
    if (!visibleSet.has(qid)) {
      answers[qid] = null;
      states[qid] = 'SKIP';
      continue;
    }
    const val = pruned[qid];
    if (qid === 'Q15' && (!val || !String(val).trim())) {
      answers[qid] = '';
      states[qid] = 'OPTIONAL_BLANK';
      continue;
    }
    if (Array.isArray(val)) {
      answers[qid] = val;
      const isUnknown = val.length === 1 && UNKNOWN_CODES[qid]?.has(val[0]);
      states[qid] = isUnknown ? 'UNKNOWN' : 'ANSWERED';
      continue;
    }
    const trimmed = typeof val === 'string' ? val.trim() : val;
    answers[qid] = trimmed ?? null;
    if (UNKNOWN_CODES[qid]?.has(trimmed)) {
      states[qid] = 'UNKNOWN';
    } else if (trimmed === null || trimmed === undefined || trimmed === '') {
      states[qid] = qid === 'Q15' ? 'OPTIONAL_BLANK' : 'MISSING';
    } else {
      states[qid] = 'ANSWERED';
    }
  }

  return {
    surveyVersion: SURVEY_VERSION,
    ineligible,
    segment: classifySegment(answers),
    answers,
    states,
    routeTaken: route,
    durationSec: typeof meta.durationSec === 'number' ? Math.max(0, Math.round(meta.durationSec)) : null,
    optionOrders: meta.optionOrders || {},
    submittedAt: meta.submittedAt || new Date().toISOString(),
  };
}

export function validateSubmission(rawAnswers = {}) {
  const errors = [];
  const pruned = pruneOrphanedAnswers(rawAnswers);
  const { route, ineligible } = computeRouteAndDerived(pruned);

  if (!pruned.Q1) {
    errors.push('Please select an answer for Q1.');
    return { valid: false, errors };
  }
  if (ineligible) {
    return { valid: true, errors: [] };
  }

  for (const qid of route) {
    const q = QUESTIONS[qid];
    const val = pruned[qid];
    if (q.type === 'single') {
      const validCodes = new Set(getOptionsForQuestion(qid, pruned).map((o) => o.code));
      if (!val || !validCodes.has(val)) {
        errors.push(`Please choose a valid option for ${qid}.`);
      }
    } else if (q.type === 'multi') {
      const validCodes = new Set(getOptionsForQuestion(qid, pruned).map((o) => o.code));
      if (!Array.isArray(val) || val.length === 0 || val.some((c) => !validCodes.has(c))) {
        errors.push(`Please select at least one valid option for ${qid}.`);
      }
    } else if (q.type === 'text') {
      const str = typeof val === 'string' ? val.trim() : '';
      if (q.required && str.length === 0) {
        errors.push(`Please enter a short response for ${qid}.`);
      }
      if (str.length > q.maxLength) {
        errors.push(`${qid} exceeds the ${q.maxLength}-character limit.`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Fix 6: Explicit professional_settings = Q2 in {A, B, C, D, E, F}
 */
export function classifySegment(answers = {}) {
  if (answers.Q1 === 'H') return 'Ineligible';
  if (answers.Q2 === 'G') return 'Student-organisation respondents';
  const isSMB = answers.Q2 === 'A' || answers.Q2 === 'B';
  const isPro = ['A', 'B', 'C', 'D', 'E', 'F'].includes(answers.Q2);

  if (answers.Q1 === 'A' && isSMB && (answers.Q3 === 'A' || answers.Q3 === 'B')) {
    return 'Primary: Accountable SMB invoice approvers';
  }
  if (answers.Q1 === 'A' && isSMB && (answers.Q3 === 'C' || answers.Q3 === 'D')) {
    return 'SMB invoice preparers & reviewers';
  }
  if (isPro && ['A', 'B', 'C'].includes(answers.Q1)) {
    return 'Other professional finance';
  }
  if (isPro && ['D', 'E', 'F', 'G'].includes(answers.Q1)) {
    return 'Professional ops & support';
  }
  return 'Other / unclassified';
}

function scoreAssumption(id, numerator, denominator) {
  const pct = denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : null;
  let verdict = 'Insufficient evidence (n < 5)';
  if (denominator >= 5) {
    verdict = 2 * numerator <= denominator ? 'INVALIDATED' : 'SUPPORTED';
  }
  const meta = ASSUMPTIONS.find((a) => a.id === id);
  return { id, title: meta.title, priorBelief: meta.priorBelief, numerator, denominator, pct, verdict };
}

/**
 * Computes exact A1-A4 falsification verdicts, Q9xQ10xQ11 matrix,
 * cohort breakdowns, and key Part A/C metrics over an array of canonical records.
 */
export function analyzeResponses(records = []) {
  const eligible = records.filter((r) => !r.ineligible);
  const segments = {};
  for (const r of eligible) {
    segments[r.segment] = (segments[r.segment] || 0) + 1;
  }

  // A1: Q12=A and Q13 in {A,B,C,D,E}; numerator Q13 in {D, E}
  const a1Pool = eligible.filter((r) => r.answers.Q12 === 'A' && ['A', 'B', 'C', 'D', 'E'].includes(r.answers.Q13));
  const a1Num = a1Pool.filter((r) => ['D', 'E'].includes(r.answers.Q13)).length;

  // A2 (Fix 3): Q10 in {A,B,C,D} (excludes Q10=E unverifiable); numerator Q10=A
  const a2Pool = eligible.filter((r) => ['A', 'B', 'C', 'D'].includes(r.answers.Q10));
  const a2Num = a2Pool.filter((r) => r.answers.Q10 === 'A').length;

  // Unverifiable source rate tracked separately: Q10=E / Q10 in {A..E}
  const q10AllKnown = eligible.filter((r) => ['A', 'B', 'C', 'D', 'E'].includes(r.answers.Q10));
  const q10Unverifiable = q10AllKnown.filter((r) => r.answers.Q10 === 'E').length;

  // A3: Q7 in {A..E} and Q8 in {A..F, H}; numerator Q8 in {A,B,C,H} (H = completed in first session, forgot duration)
  const a3Pool = eligible.filter((r) => ['A', 'B', 'C', 'D', 'E'].includes(r.answers.Q7) && ['A', 'B', 'C', 'D', 'E', 'F', 'H'].includes(r.answers.Q8));
  const a3Num = a3Pool.filter((r) => ['A', 'B', 'C', 'H'].includes(r.answers.Q8)).length;

  // A4: Q9 in {A,B,C,D}; numerator Q9 in {A,B}
  const a4Pool = eligible.filter((r) => ['A', 'B', 'C', 'D'].includes(r.answers.Q9));
  const a4Num = a4Pool.filter((r) => ['A', 'B'].includes(r.answers.Q9)).length;

  // Q9 x Q10 x Q11 verification-by-consequence matrix
  const matrixRows = ['A', 'B', 'C', 'D'];
  const matrixCols = ['A', 'B', 'C', 'D', 'E'];
  const matrix = {};
  for (const row of matrixRows) {
    matrix[row] = {};
    for (const col of matrixCols) {
      matrix[row][col] = { count: 0, substantiveOverrides: 0 };
    }
  }
  for (const r of eligible) {
    const q9 = r.answers.Q9;
    const q10 = r.answers.Q10;
    if (matrix[q9] && matrix[q9][q10]) {
      matrix[q9][q10].count += 1;
      if (r.answers.Q11 === 'C' || r.answers.Q11 === 'D') {
        matrix[q9][q10].substantiveOverrides += 1;
      }
    }
  }

  // Additional Part A / C descriptive metrics
  const q7Trials = eligible.filter((r) => ['A', 'B', 'C', 'D', 'E'].includes(r.answers.Q7));
  const setupAbandoned = q7Trials.filter((r) => r.answers.Q7 === 'D').length;
  const q6Valid = eligible.filter((r) => Array.isArray(r.answers.Q6) && !(r.answers.Q6.length === 1 && r.answers.Q6[0] === 'F'));
  const messyInput = q6Valid.filter((r) => r.answers.Q6.includes('A')).length;
  const sourceConflict = q6Valid.filter((r) => r.answers.Q6.includes('B')).length;
  const q11Completed = eligible.filter((r) => ['A', 'B', 'C', 'D', 'E'].includes(r.answers.Q11));
  const substantiveOverride = q11Completed.filter((r) => ['C', 'D'].includes(r.answers.Q11)).length;
  const checkedMoreAfterError = a1Pool.filter((r) => r.answers.Q13 === 'A').length;
  const manualFallbackAfterError = a1Pool.filter((r) => r.answers.Q13 === 'E').length;
  const toolSwitchAfterError = a1Pool.filter((r) => r.answers.Q13 === 'D').length;

  const durations = eligible.map((r) => r.durationSec).filter((d) => typeof d === 'number' && d > 0).sort((a, b) => a - b);
  const medianDurationSec = durations.length > 0 ? durations[Math.floor(durations.length / 2)] : null;

  return {
    totalSubmissions: records.length,
    eligibleCount: eligible.length,
    ineligibleCount: records.length - eligible.length,
    medianDurationSec,
    segments,
    assumptions: [
      scoreAssumption('A1', a1Num, a1Pool.length),
      scoreAssumption('A2', a2Num, a2Pool.length),
      scoreAssumption('A3', a3Num, a3Pool.length),
      scoreAssumption('A4', a4Num, a4Pool.length),
    ],
    metrics: {
      setupAbandonment: { num: setupAbandoned, den: q7Trials.length },
      unverifiableSourceRate: { num: q10Unverifiable, den: q10AllKnown.length },
      messyInputExposure: { num: messyInput, den: q6Valid.length },
      sourceConflictExposure: { num: sourceConflict, den: q6Valid.length },
      substantiveOverrideRate: { num: substantiveOverride, den: q11Completed.length },
      checkedMoreAfterError: { num: checkedMoreAfterError, den: a1Pool.length },
      manualFallbackAfterError: { num: manualFallbackAfterError, den: a1Pool.length },
      toolSwitchAfterError: { num: toolSwitchAfterError, den: a1Pool.length },
    },
    matrix,
  };
}

/**
 * RFC-4180 + spreadsheet formula-injection safe CSV serializer (universal-frontend §3.23)
 */
export function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportRecordsToCsv(records = []) {
  const headers = [
    'respondent_id',
    'submitted_at',
    'duration_sec',
    'ineligible',
    'segment',
    ...QUESTION_ORDER.flatMap((q) => [q, `${q}_state`]),
  ];

  const rows = records.map((r, idx) => {
    const rid = r.respondentId || `R${String(idx + 1).padStart(2, '0')}`;
    const cells = [
      rid,
      r.submittedAt || '',
      r.durationSec ?? '',
      r.ineligible ? 'true' : 'false',
      r.segment || '',
    ];
    for (const q of QUESTION_ORDER) {
      const val = r.answers?.[q];
      const st = r.states?.[q] || '';
      const formattedVal = Array.isArray(val) ? val.join('|') : (val ?? '');
      cells.push(formattedVal, st);
    }
    return cells.map(escapeCsvCell).join(',');
  });

  return [headers.join(','), ...rows].join('\r\n');
}
