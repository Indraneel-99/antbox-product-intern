import {
  buildCanonicalRecord,
  analyzeResponses,
  exportRecordsToCsv,
} from './survey-engine.js';

const summaryGrid = document.getElementById('summary-grid');
const assumptionsBody = document.getElementById('assumptions-body');
const matrixBody = document.getElementById('matrix-body');
const segmentsBody = document.getElementById('segments-body');
const ledgerBody = document.getElementById('ledger-body');
const ledgerPager = document.getElementById('ledger-pager');
const statusBanner = document.getElementById('status-banner');

const PAGE_SIZE = 10;
const ADMIN_KEY_STORAGE = 'everyday_work_study_admin_key';
let currentPage = 1;
let allRecords = [];
let isAdminSession = false;

function getAdminKey() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('key');
    if (fromUrl) {
      sessionStorage.setItem(ADMIN_KEY_STORAGE, fromUrl);
      const cleanUrl = window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
      return fromUrl;
    }
    return sessionStorage.getItem(ADMIN_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

function setAdminKey(val) {
  try {
    if (val) sessionStorage.setItem(ADMIN_KEY_STORAGE, val.trim());
    else sessionStorage.removeItem(ADMIN_KEY_STORAGE);
  } catch { /* ignore */ }
}

function authHeaders() {
  const key = getAdminKey();
  return key ? { 'x-admin-key': key } : {};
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

function formatFrac(obj) {
  if (!obj || obj.den === 0) return '0 / 0';
  const pct = Math.round((obj.num / obj.den) * 1000) / 10;
  return `${obj.num} / ${obj.den} (${pct}%)`;
}

function formatSec(sec) {
  if (!sec && sec !== 0) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function renderSummary(analysis) {
  clearEl(summaryGrid);
  const cards = [
    { label: 'Eligible responses (target 15+)', value: String(analysis.eligibleCount) },
    { label: 'Total submissions', value: String(analysis.totalSubmissions) },
    { label: 'Median completion time', value: formatSec(analysis.medianDurationSec) },
    {
      label: 'Primary SMB invoice approvers',
      value: String(analysis.segments['Primary: Accountable SMB invoice approvers'] || 0),
    },
  ];
  for (const c of cards) {
    const box = el('div', { className: 'stat-box' });
    box.appendChild(el('div', { className: 'stat-box__label' }, c.label));
    box.appendChild(el('div', { className: 'stat-box__value' }, c.value));
    summaryGrid.appendChild(box);
  }
}

function renderAssumptions(analysis) {
  clearEl(assumptionsBody);
  for (const a of analysis.assumptions) {
    const tr = el('tr');
    tr.appendChild(el('td', {}, a.id));
    const desc = el('td');
    desc.appendChild(el('strong', {}, a.title));
    desc.appendChild(el('div', { className: 'meta-pill' }, a.priorBelief));
    tr.appendChild(desc);

    const obs = a.denominator > 0 ? `${a.numerator} / ${a.denominator} (${a.pct}%)` : '0 / 0';
    tr.appendChild(el('td', {}, obs));

    const badgeClass =
      a.verdict === 'INVALIDATED'
        ? 'badge badge--invalidated'
        : a.verdict === 'SUPPORTED'
          ? 'badge badge--supported'
          : 'badge badge--pending';
    const tdVerdict = el('td');
    tdVerdict.appendChild(el('span', { className: badgeClass }, a.verdict));
    tr.appendChild(tdVerdict);

    assumptionsBody.appendChild(tr);
  }
}

function renderMatrix(analysis) {
  clearEl(matrixBody);
  const rowLabels = {
    A: 'Private draft (A)',
    B: 'Internal workflow (B)',
    C: 'Sent externally (C)',
    D: 'Money / official filing (D)',
  };
  const cols = ['A', 'B', 'C', 'D', 'E'];
  for (const [rowKey, label] of Object.entries(rowLabels)) {
    const tr = el('tr');
    tr.appendChild(el('td', {}, label));
    for (const colKey of cols) {
      const cell = analysis.matrix[rowKey]?.[colKey] || { count: 0, substantiveOverrides: 0 };
      const text =
        cell.count === 0
          ? '—'
          : cell.substantiveOverrides > 0
            ? `${cell.count} (${cell.substantiveOverrides} edited)`
            : String(cell.count);
      tr.appendChild(el('td', {}, text));
    }
    matrixBody.appendChild(tr);
  }
}

function renderSegments(analysis) {
  clearEl(segmentsBody);
  const entries = Object.entries(analysis.segments);
  if (entries.length === 0) {
    const tr = el('tr');
    const td = el('td', { colspan: '2', className: 'empty-state' }, 'No responses recorded yet. Share the survey link to collect real data.');
    tr.appendChild(td);
    segmentsBody.appendChild(tr);
  } else {
    for (const [seg, count] of entries) {
      const tr = el('tr');
      tr.appendChild(el('td', {}, seg));
      tr.appendChild(el('td', {}, String(count)));
      segmentsBody.appendChild(tr);
    }
  }

  const m = analysis.metrics;
  const metricRows = [
    ['Setup abandonment (Q7D / Q7A–E)', formatFrac(m.setupAbandonment)],
    ['Messy / unreadable input exposure (Q6A)', formatFrac(m.messyInputExposure)],
    ['Conflicting multi-source exposure (Q6B)', formatFrac(m.sourceConflictExposure)],
    ['Unverifiable / missing source rate (Q10E / Q10A–E)', formatFrac(m.unverifiableSourceRate)],
    ['Substantive override rate (Q11C+D / Q11A–E)', formatFrac(m.substantiveOverrideRate)],
    ['Checked MORE after confirmed error (Q13A)', formatFrac(m.checkedMoreAfterError)],
    ['Switched AI tool after error (Q13D)', formatFrac(m.toolSwitchAfterError)],
    ['Went manual after error (Q13E)', formatFrac(m.manualFallbackAfterError)],
  ];
  for (const [label, val] of metricRows) {
    const tr = el('tr');
    tr.appendChild(el('td', {}, label));
    tr.appendChild(el('td', {}, val));
    segmentsBody.appendChild(tr);
  }
}

function renderLedgerPage() {
  clearEl(ledgerBody);
  clearEl(ledgerPager);

  if (allRecords.length === 0) {
    const tr = el('tr');
    const td = el('td', { colspan: '7', className: 'empty-state' }, 'No responses yet. Open the survey and run your timed mobile pilot or share the link.');
    tr.appendChild(td);
    ledgerBody.appendChild(tr);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(allRecords.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE;
  const slice = allRecords.slice(start, start + PAGE_SIZE);

  for (const r of slice) {
    const tr = el('tr');
    tr.appendChild(el('td', {}, r.respondentId || '—'));
    tr.appendChild(el('td', {}, r.segment || '—'));
    tr.appendChild(el('td', {}, r.answers?.Q7 || r.states?.Q7 || '—'));
    tr.appendChild(el('td', {}, r.answers?.Q5 || '—'));
    tr.appendChild(el('td', {}, r.answers?.Q15 || '—'));
    tr.appendChild(el('td', {}, formatSec(r.durationSec)));

    const tdAction = el('td');
    const isExternal = Boolean(window.SURVEY_CONFIG && /^https?:\/\//i.test(window.SURVEY_CONFIG.RESULTS_URL || ''));
    if (isExternal) {
      tdAction.appendChild(el('span', { className: 'meta-pill' }, 'In Sheet'));
    } else if (!isAdminSession) {
      tdAction.appendChild(el('span', { className: 'meta-pill' }, 'Verified'));
    } else {
      const delBtn = el('button', { type: 'button', className: 'btn btn-ghost', 'aria-label': `Delete ${r.respondentId}` }, 'Remove');
      delBtn.style.minHeight = '36px';
      delBtn.style.padding = '4px 10px';
      delBtn.style.fontSize = '0.8rem';
      delBtn.addEventListener('click', async () => {
        const delUrl = r.blobPathname
          ? `/api/responses?pathname=${encodeURIComponent(r.blobPathname)}`
          : `/api/responses/${encodeURIComponent(r.respondentId)}`;
        await fetch(delUrl, { method: 'DELETE', headers: authHeaders() });
        loadResults();
      });
      tdAction.appendChild(delBtn);
    }
    tr.appendChild(tdAction);

    ledgerBody.appendChild(tr);
  }

  if (totalPages > 1) {
    const prevBtn = el('button', { type: 'button', className: 'btn btn-ghost', disabled: currentPage <= 1 ? 'disabled' : null }, 'Previous');
    prevBtn.addEventListener('click', () => {
      currentPage -= 1;
      renderLedgerPage();
    });
    const nextBtn = el('button', { type: 'button', className: 'btn btn-ghost', disabled: currentPage >= totalPages ? 'disabled' : null }, 'Next');
    nextBtn.addEventListener('click', () => {
      currentPage += 1;
      renderLedgerPage();
    });
    ledgerPager.appendChild(prevBtn);
    ledgerPager.appendChild(el('span', { className: 'meta-pill' }, `Page ${currentPage} of ${totalPages}`));
    ledgerPager.appendChild(nextBtn);
  }
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let latestAnalysis = null;

function wireClientExports() {
  const csvBtn = document.getElementById('export-csv-btn');
  const jsonBtn = document.getElementById('export-json-btn');
  if (csvBtn) {
    csvBtn.addEventListener('click', (e) => {
      e.preventDefault();
      triggerDownload('part-a-survey-responses.csv', exportRecordsToCsv(allRecords), 'text/csv;charset=utf-8');
    });
  }
  if (jsonBtn) {
    jsonBtn.addEventListener('click', (e) => {
      e.preventDefault();
      triggerDownload(
        'part-a-survey-responses.json',
        JSON.stringify({ analysis: latestAnalysis, records: allRecords }, null, 2),
        'application/json;charset=utf-8'
      );
    });
  }
}

function renderKeyPrompt(message) {
  clearEl(statusBanner);
  const box = el('div', { className: 'panel' });
  box.appendChild(el('h2', {}, 'Researcher access key'));
  box.appendChild(el('p', { className: 'helper-text' }, message || 'Enter your researcher key to view anonymous responses and download exports.'));

  const row = el('div');
  row.style.display = 'flex';
  row.style.flexWrap = 'wrap';
  row.style.gap = '10px';
  row.style.marginTop = '12px';

  const input = el('input', {
    type: 'password',
    placeholder: 'Paste researcher key',
    'aria-label': 'Researcher access key',
  });
  input.style.minHeight = '44px';
  input.style.padding = '8px 12px';
  input.style.borderRadius = '8px';
  input.style.border = '1.5px solid var(--rule-strong)';
  input.style.fontFamily = 'var(--font-body)';
  input.style.width = '280px';

  const submitBtn = el('button', { type: 'button', className: 'btn btn-primary' }, 'Unlock results');
  const unlock = () => {
    setAdminKey(input.value);
    loadResults();
  };
  submitBtn.addEventListener('click', unlock);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') unlock();
  });

  row.appendChild(input);
  row.appendChild(submitBtn);
  box.appendChild(row);
  statusBanner.appendChild(box);
}

async function loadResults() {
  clearEl(statusBanner);
  try {
    const url = (window.SURVEY_CONFIG && window.SURVEY_CONFIG.RESULTS_URL) || '/api/results';
    const resp = await fetch(url, { headers: authHeaders() });
    if (resp.status === 401 || resp.status === 403) {
      const errData = await resp.json().catch(() => ({}));
      renderKeyPrompt(errData.error);
      return;
    }
    if (!resp.ok) throw new Error('Could not load saved survey results.');
    const data = await resp.json();
    isAdminSession = Boolean(data.isAdmin);
    const rawRecords = data.records || [];
    allRecords = rawRecords.map((r, idx) => {
      if (r.states && r.segment) return r;
      const canonical = buildCanonicalRecord(r.answers || {}, {
        durationSec: r.durationSec,
        optionOrders: r.optionOrders,
        submittedAt: r.submittedAt,
      });
      return { ...canonical, respondentId: r.respondentId || `R${String(idx + 1).padStart(2, '0')}` };
    });
    const analysis = data.analysis || analyzeResponses(allRecords);
    latestAnalysis = analysis;
    renderSummary(analysis);
    renderAssumptions(analysis);
    renderMatrix(analysis);
    renderSegments(analysis);
    renderLedgerPage();
  } catch (err) {
    statusBanner.appendChild(el('div', { className: 'error-banner' }, err.message || 'Could not load results.'));
  }
}

wireClientExports();
loadResults();
