import {
  QUESTIONS,
  getOptionsForQuestion,
  getPromptText,
  getHelperText,
  computeRouteAndDerived,
  pruneOrphanedAnswers,
  validateSubmission,
} from './survey-engine.js';

const stageBody = document.getElementById('stage-body');
const stageFooter = document.getElementById('stage-footer');
const progressFill = document.getElementById('progress-fill');
const topMeta = document.getElementById('top-meta');

const DRAFT_KEY = 'everyday_work_study_draft_v2_1';

const state = {
  screen: 'intro', // 'intro' | 'question' | 'submitting' | 'done' | 'ineligible'
  questionId: 'Q1',
  answers: {},
  optionOrders: {},
  startedAtMs: null,
  error: '',
  respondentId: null,
};

function saveDraft() {
  try {
    if (state.screen === 'question') {
      sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          questionId: state.questionId,
          answers: state.answers,
          optionOrders: state.optionOrders,
          startedAtMs: state.startedAtMs,
        })
      );
    } else {
      sessionStorage.removeItem(DRAFT_KEY);
    }
  } catch { /* ignore storage restrictions */ }
}

function restoreDraft() {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && saved.answers && typeof saved.questionId === 'string') {
      state.answers = pruneOrphanedAnswers(saved.answers);
      state.optionOrders = saved.optionOrders || {};
      state.startedAtMs = saved.startedAtMs || Date.now();
      const { route } = computeRouteAndDerived(state.answers);
      state.questionId = route.includes(saved.questionId) ? saved.questionId : route[route.length - 1] || 'Q1';
      state.screen = 'question';
    }
  } catch { /* ignore corrupted storage */ }
}

function shuffleSlice(options, startIdx, endIdx) {
  const copy = options.slice();
  for (let i = endIdx; i > startIdx; i -= 1) {
    const j = startIdx + Math.floor(Math.random() * (i - startIdx + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getDisplayOptions(qid) {
  const raw = getOptionsForQuestion(qid, state.answers);
  const q = QUESTIONS[qid];
  if (!q || !q.shuffleRange) return raw;

  if (!state.optionOrders[qid]) {
    const [s, e] = q.shuffleRange;
    const shuffled = shuffleSlice(raw, s, Math.min(e, raw.length - 1));
    state.optionOrders[qid] = shuffled.map((o) => o.code);
  }

  const byCode = new Map(raw.map((o) => [o.code, o]));
  return state.optionOrders[qid].map((c) => byCode.get(c)).filter(Boolean);
}

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (text) node.textContent = text;
  return node;
}

function updateProgress() {
  if (state.screen === 'intro') {
    progressFill.style.width = '0%';
    topMeta.textContent = 'Under 3 minutes · Anonymous';
    return;
  }
  if (state.screen === 'done' || state.screen === 'ineligible') {
    progressFill.style.width = '100%';
    topMeta.textContent = 'Completed';
    return;
  }
  const { route } = computeRouteAndDerived(state.answers);
  const idx = Math.max(0, route.indexOf(state.questionId));
  const pct = Math.min(96, Math.round(((idx + 1) / Math.max(route.length, 1)) * 100));
  progressFill.style.width = `${pct}%`;
  topMeta.textContent = `Question ${idx + 1} of ${route.length}`;
}

function renderIntro() {
  clearEl(stageBody);
  clearEl(stageFooter);
  updateProgress();

  const wrap = el('div', { className: 'stage-enter' });
  wrap.style.display = 'flex';
  wrap.style.flexDirection = 'column';
  wrap.style.gap = '18px';

  wrap.appendChild(el('h1', { className: 'intro-title' }, 'How You Handle Everyday Work'));
  wrap.appendChild(
    el(
      'p',
      { className: 'helper-text' },
      "This anonymous survey takes under 3 minutes and asks about a recurring task you've handled recently, whether manually or with software. Your answers and exact words may be quoted anonymously in a student research report, so please leave out names, company details, and confidential information."
    )
  );

  const facts = el('ul', { className: 'fact-list' });
  facts.appendChild(el('li', {}, 'No sign-in or email required.'));
  facts.appendChild(el('li', {}, 'Answer based on what you actually did recently — manual workflows are equally welcome.'));
  facts.appendChild(el('li', {}, 'Only one short sentence is required to type; everything else is a single tap.'));
  wrap.appendChild(facts);

  stageBody.appendChild(wrap);

  const startBtn = el('button', { type: 'button', className: 'btn btn-primary' }, 'Start survey');
  startBtn.addEventListener('click', () => {
    state.startedAtMs = Date.now();
    state.screen = 'question';
    state.questionId = 'Q1';
    state.error = '';
    render();
  });

  stageFooter.appendChild(el('span', { className: 'kbd-hint' }, 'Press Enter to begin'));
  stageFooter.appendChild(startBtn);
}

function canAdvanceCurrent() {
  const q = QUESTIONS[state.questionId];
  if (!q) return false;
  const val = state.answers[q.id];
  if (q.type === 'single') return Boolean(val);
  if (q.type === 'multi') return Array.isArray(val) && val.length > 0;
  if (q.type === 'text') {
    const str = typeof val === 'string' ? val.trim() : '';
    if (q.required && str.length === 0) return false;
    return str.length <= q.maxLength;
  }
  return false;
}

async function submitCurrentSurvey() {
  const check = validateSubmission(state.answers);
  if (!check.valid) {
    state.error = check.errors[0] || 'Please check your answer before submitting.';
    render();
    return;
  }

  state.screen = 'submitting';
  state.error = '';
  render();

  const durationSec = state.startedAtMs ? Math.max(1, Math.round((Date.now() - state.startedAtMs) / 1000)) : null;
  const payload = {
    answers: pruneOrphanedAnswers(state.answers),
    durationSec,
    optionOrders: state.optionOrders,
  };

  try {
    const endpoint = (window.SURVEY_CONFIG && window.SURVEY_CONFIG.SUBMIT_URL) || '/api/responses';
    const isExternal = /^https?:\/\//i.test(endpoint);
    const resp = await fetch(endpoint, {
      method: 'POST',
      // text/plain avoids CORS preflight failures on Google Apps Script Web Apps while remaining valid JSON
      headers: { 'Content-Type': isExternal ? 'text/plain;charset=utf-8' : 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || 'Could not save your response. Please try again.');
    }
    state.respondentId = data.respondentId || null;
    state.screen = data.ineligible ? 'ineligible' : 'done';
    render();
  } catch (err) {
    state.screen = 'question';
    state.error = err.message || 'Could not reach the server. Please try submitting again.';
    render();
  }
}

function goNext() {
  const q = QUESTIONS[state.questionId];
  if (!canAdvanceCurrent()) {
    state.error =
      q.type === 'text'
        ? 'Please write one short sentence (or "None") to continue.'
        : 'Please select an option to continue.';
    render();
    return;
  }
  state.error = '';
  state.answers = pruneOrphanedAnswers(state.answers);

  const { route, ineligible } = computeRouteAndDerived(state.answers);
  if (ineligible) {
    submitCurrentSurvey();
    return;
  }

  const idx = route.indexOf(state.questionId);
  if (idx === -1 || idx >= route.length - 1) {
    submitCurrentSurvey();
    return;
  }
  state.questionId = route[idx + 1];
  render();
}

function goBack() {
  state.error = '';
  const { route } = computeRouteAndDerived(state.answers);
  const idx = route.indexOf(state.questionId);
  if (idx <= 0) {
    state.screen = 'intro';
    render();
    return;
  }
  state.questionId = route[idx - 1];
  render();
}

function renderQuestion() {
  clearEl(stageBody);
  clearEl(stageFooter);
  updateProgress();

  const q = QUESTIONS[state.questionId];
  const { route } = computeRouteAndDerived(state.answers);
  const idx = route.indexOf(q.id);
  const isLast = idx === route.length - 1 || (q.id === 'Q1' && state.answers.Q1 === 'H');

  const wrap = el('div', { className: 'stage-enter' });
  wrap.style.display = 'flex';
  wrap.style.flexDirection = 'column';
  wrap.style.gap = '16px';

  if (q.contextBanner) {
    wrap.appendChild(el('div', { className: 'context-ribbon' }, q.contextBanner));
  }

  const stepMeta = el('div', { className: 'step-meta' });
  stepMeta.appendChild(el('span', {}, q.section));
  stepMeta.appendChild(el('span', {}, `${q.id}`));
  wrap.appendChild(stepMeta);

  wrap.appendChild(el('h1', { className: 'question-title', id: 'q-heading' }, getPromptText(q.id, state.answers)));

  const helper = getHelperText(q.id, state.answers);
  if (helper) {
    wrap.appendChild(el('p', { className: 'helper-text' }, helper));
  }

  if (q.type === 'single' || q.type === 'multi') {
    const options = getDisplayOptions(q.id);
    const list = el('div', {
      className: 'option-list',
      role: q.type === 'single' ? 'radiogroup' : 'group',
      'aria-labelledby': 'q-heading',
    });

    options.forEach((opt, i) => {
      const selected =
        q.type === 'single'
          ? state.answers[q.id] === opt.code
          : Array.isArray(state.answers[q.id]) && state.answers[q.id].includes(opt.code);

      const btn = el('button', {
        type: 'button',
        className: 'option-btn',
        role: q.type === 'single' ? 'radio' : 'checkbox',
        'aria-checked': selected ? 'true' : 'false',
        'data-option-index': String(i),
      });

      const keyLabel = String.fromCharCode(65 + i);
      btn.appendChild(el('span', { className: 'option-key', 'aria-hidden': 'true' }, keyLabel));
      btn.appendChild(el('span', { className: 'option-label' }, opt.label));

      btn.addEventListener('click', () => {
        state.error = '';
        if (q.type === 'single') {
          state.answers[q.id] = opt.code;
          state.answers = pruneOrphanedAnswers(state.answers);
        } else {
          const prev = Array.isArray(state.answers[q.id]) ? state.answers[q.id].slice() : [];
          const exclusive = new Set(q.exclusiveCodes || []);
          if (exclusive.has(opt.code)) {
            state.answers[q.id] = prev.includes(opt.code) ? [] : [opt.code];
          } else {
            const withoutExclusive = prev.filter((c) => !exclusive.has(c));
            const exists = withoutExclusive.includes(opt.code);
            state.answers[q.id] = exists
              ? withoutExclusive.filter((c) => c !== opt.code)
              : [...withoutExclusive, opt.code];
          }
        }
        render();
      });

      list.appendChild(btn);
    });

    wrap.appendChild(list);
  } else if (q.type === 'text') {
    const textarea = el('textarea', {
      className: 'text-field',
      id: 'text-answer',
      maxlength: String(q.maxLength),
      placeholder: q.placeholder || '',
      'aria-labelledby': 'q-heading',
    });
    textarea.value = typeof state.answers[q.id] === 'string' ? state.answers[q.id] : '';

    const counter = el('div', { className: 'char-hint', id: 'char-hint' });
    const updateCounter = () => {
      const len = textarea.value.length;
      counter.textContent = len >= (q.softCounterAt || 350) ? `${len} / ${q.maxLength} characters` : '';
    };
    updateCounter();

    textarea.addEventListener('input', () => {
      state.answers[q.id] = textarea.value;
      state.error = '';
      updateCounter();
      const nextButton = document.getElementById('next-btn');
      if (nextButton) nextButton.disabled = !canAdvanceCurrent();
    });

    wrap.appendChild(textarea);
    wrap.appendChild(counter);
    setTimeout(() => textarea.focus(), 40);
  }

  if (state.error) {
    wrap.appendChild(el('div', { className: 'error-banner', role: 'status' }, state.error));
  }

  stageBody.appendChild(wrap);

  const backBtn = el('button', { type: 'button', className: 'btn btn-ghost' }, 'Back');
  backBtn.addEventListener('click', goBack);

  const nextLabel = isLast ? 'Submit responses' : 'Continue';
  const nextBtn = el(
    'button',
    {
      type: 'button',
      id: 'next-btn',
      className: 'btn btn-primary',
      disabled: canAdvanceCurrent() ? null : 'disabled',
    },
    nextLabel
  );
  nextBtn.addEventListener('click', goNext);

  stageFooter.appendChild(backBtn);
  stageFooter.appendChild(nextBtn);
}

function renderSubmitting() {
  clearEl(stageBody);
  clearEl(stageFooter);
  const wrap = el('div', { className: 'stage-enter' });
  wrap.appendChild(el('h1', { className: 'question-title' }, 'Saving your anonymous response...'));
  wrap.appendChild(el('p', { className: 'helper-text' }, 'This takes a second.'));
  stageBody.appendChild(wrap);
}

function renderDone(ineligible) {
  clearEl(stageBody);
  clearEl(stageFooter);
  updateProgress();

  const wrap = el('div', { className: 'stage-enter' });
  wrap.style.display = 'flex';
  wrap.style.flexDirection = 'column';
  wrap.style.gap = '14px';

  if (ineligible) {
    wrap.appendChild(el('h1', { className: 'intro-title' }, 'Thank you for checking in'));
    wrap.appendChild(
      el(
        'p',
        { className: 'helper-text' },
        'This study focuses on recurring operational, finance, support, or admin tasks handled in the past 30 days. Your response has been recorded and no further questions are needed.'
      )
    );
  } else {
    wrap.appendChild(el('h1', { className: 'intro-title' }, 'Response recorded — thank you'));
    wrap.appendChild(
      el(
        'p',
        { className: 'helper-text' },
        'Your anonymous answers are saved. Honest accounts of what actually happened are the single most useful part of this research.'
      )
    );
    if (state.respondentId) {
      wrap.appendChild(
        el('p', { className: 'meta-pill' }, `Anonymous reference ID: ${state.respondentId}`)
      );
    }
  }

  stageBody.appendChild(wrap);

  const resetBtn = el('button', { type: 'button', className: 'btn btn-ghost' }, 'Submit another response');
  resetBtn.addEventListener('click', () => {
    state.screen = 'intro';
    state.questionId = 'Q1';
    state.answers = {};
    state.optionOrders = {};
    state.startedAtMs = null;
    state.error = '';
    state.respondentId = null;
    render();
  });
  stageFooter.appendChild(el('span', { className: 'meta-pill' }, 'Safe to close this tab'));
  stageFooter.appendChild(resetBtn);
}

function render() {
  saveDraft();
  if (state.screen === 'intro') renderIntro();
  else if (state.screen === 'question') renderQuestion();
  else if (state.screen === 'submitting') renderSubmitting();
  else if (state.screen === 'done') renderDone(false);
  else if (state.screen === 'ineligible') renderDone(true);
}

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const inText = tag === 'TEXTAREA' || tag === 'INPUT';

  if (state.screen === 'intro' && e.key === 'Enter') {
    e.preventDefault();
    state.startedAtMs = Date.now();
    state.screen = 'question';
    state.questionId = 'Q1';
    render();
    return;
  }

  if (state.screen !== 'question') return;

  if (inText) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      goNext();
    }
    return;
  }

  if (e.key === 'Enter') {
    e.preventDefault();
    goNext();
    return;
  }

  const upper = e.key.toUpperCase();
  if (/^[A-I]$/.test(upper)) {
    const idx = upper.charCodeAt(0) - 65;
    const targetBtn = document.querySelector(`.option-btn[data-option-index="${idx}"]`);
    if (targetBtn) {
      e.preventDefault();
      targetBtn.click();
    }
  }
});

restoreDraft();
render();
