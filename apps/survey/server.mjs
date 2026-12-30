import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  buildCanonicalRecord,
  validateSubmission,
  analyzeResponses,
  exportRecordsToCsv,
} from './public/survey-engine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = process.env.SURVEY_DB_PATH || path.join(DATA_DIR, 'responses.sqlite');
const PORT = Number(process.env.PORT || 4173);

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export function openSurveyDb(dbPath = DB_PATH) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      respondent_id TEXT NOT NULL UNIQUE,
      submitted_at TEXT NOT NULL,
      duration_sec INTEGER,
      ineligible INTEGER NOT NULL DEFAULT 0,
      segment TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
  `);
  return db;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

export function loadAllRecords(db) {
  const rows = db.prepare('SELECT id, respondent_id, payload_json FROM responses ORDER BY id ASC').all();
  return rows.map((row) => {
    const parsed = JSON.parse(row.payload_json);
    return { ...parsed, id: row.id, respondentId: row.respondent_id };
  });
}

function isLocalAdminRequest(req) {
  // Block public tunnel traffic (Cloudflare, localhost.run, or any non-localhost Host)
  if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) return false;
  const host = String(req.headers.host || '').toLowerCase();
  if (!host.startsWith('127.0.0.1') && !host.startsWith('localhost') && !host.startsWith('[::1]')) {
    return false;
  }
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function buildInlinedSurveyHtml() {
  const css = fs.readFileSync(path.join(PUBLIC_DIR, 'styles.css'), 'utf8');
  const configJs = fs.readFileSync(path.join(PUBLIC_DIR, 'config.js'), 'utf8');
  const engineJs = fs
    .readFileSync(path.join(PUBLIC_DIR, 'survey-engine.js'), 'utf8')
    .replace(/^export\s+/gm, '');
  const appJs = fs
    .readFileSync(path.join(PUBLIC_DIR, 'survey-ui.js'), 'utf8')
    .replace(/import\s*\{[\s\S]*?\}\s*from\s*'\.\/survey-engine\.js';\s*/, '');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>How You Handle Everyday Work</title>
    <style>${css}</style>
  </head>
  <body>
    <a class="skip-link" href="#survey-main">Skip to survey</a>
    <div class="shell">
      <header class="topbar">
        <span class="brand">
          <span class="brand-mark" aria-hidden="true">W</span>
          <span>Everyday Work Study</span>
        </span>
        <span class="meta-pill" id="top-meta">Under 3 minutes</span>
      </header>
      <main id="survey-main" class="card" aria-live="polite">
        <div class="step-rail" aria-hidden="true">
          <div class="step-rail__fill" id="progress-fill"></div>
        </div>
        <div class="card-body" id="stage-body"></div>
        <div class="card-footer" id="stage-footer"></div>
      </main>
    </div>
    <script>
${configJs}
(function () {
${engineJs}
${appJs}
})();
    </script>
  </body>
</html>`;
}

export function createSurveyServer(dbPath = DB_PATH) {
  const db = openSurveyDb(dbPath);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    // API: Submit survey response
    if (req.method === 'POST' && pathname === '/api/responses') {
      try {
        const body = await readJsonBody(req);
        const rawAnswers = body.answers || {};
        const validation = validateSubmission(rawAnswers);
        if (!validation.valid) {
          sendJson(res, 400, { error: validation.errors[0] || 'Please check your answers.', errors: validation.errors });
          return;
        }
        const canonical = buildCanonicalRecord(rawAnswers, {
          durationSec: body.durationSec,
          optionOrders: body.optionOrders,
        });

        const countRow = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM responses').get();
        const respondentId = `R${String(countRow.next_id).padStart(2, '0')}`;
        const recordWithId = { ...canonical, respondentId };

        db.prepare(
          `INSERT INTO responses (respondent_id, submitted_at, duration_sec, ineligible, segment, payload_json)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          respondentId,
          recordWithId.submittedAt,
          recordWithId.durationSec,
          recordWithId.ineligible ? 1 : 0,
          recordWithId.segment,
          JSON.stringify(recordWithId)
        );

        sendJson(res, 201, { ok: true, respondentId, ineligible: recordWithId.ineligible });
      } catch (err) {
        sendJson(res, 400, { error: err.message || 'Could not save your response.' });
      }
      return;
    }

    // API: Results & Live Analysis (local researcher console only)
    if (req.method === 'GET' && pathname === '/api/results') {
      if (!isLocalAdminRequest(req)) {
        sendJson(res, 403, { error: 'Researcher console is restricted to localhost.' });
        return;
      }
      const records = loadAllRecords(db);
      const analysis = analyzeResponses(records);
      sendJson(res, 200, { analysis, records });
      return;
    }

    // API: CSV Export (RFC-4180 escaped, local researcher console only)
    if (req.method === 'GET' && pathname === '/api/export.csv') {
      if (!isLocalAdminRequest(req)) {
        sendJson(res, 403, { error: 'Export is restricted to localhost.' });
        return;
      }
      const records = loadAllRecords(db);
      const csv = exportRecordsToCsv(records);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="part-a-survey-responses.csv"',
        'Cache-Control': 'no-store',
      });
      res.end(csv);
      return;
    }

    // API: JSON Export (local researcher console only)
    if (req.method === 'GET' && pathname === '/api/export.json') {
      if (!isLocalAdminRequest(req)) {
        sendJson(res, 403, { error: 'Export is restricted to localhost.' });
        return;
      }
      const records = loadAllRecords(db);
      const analysis = analyzeResponses(records);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="part-a-survey-responses.json"',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ analysis, records }, null, 2));
      return;
    }

    // API: Delete a pilot/test entry by respondentId (local researcher console only)
    if (req.method === 'DELETE' && pathname.startsWith('/api/responses/')) {
      if (!isLocalAdminRequest(req)) {
        sendJson(res, 403, { error: 'Delete is restricted to localhost.' });
        return;
      }
      const rid = decodeURIComponent(pathname.slice('/api/responses/'.length));
      const info = db.prepare('DELETE FROM responses WHERE respondent_id = ?').run(rid);
      sendJson(res, info.changes > 0 ? 200 : 404, { ok: info.changes > 0, deleted: rid });
      return;
    }

    // Fast single-request gzipped HTML for respondent survey root (1 round-trip, zero external font blocking)
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const html = buildInlinedSurveyHtml();
      const acceptGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
      const body = acceptGzip ? zlib.gzipSync(Buffer.from(html, 'utf8')) : Buffer.from(html, 'utf8');
      const headers = {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
      };
      if (acceptGzip) headers['Content-Encoding'] = 'gzip';
      res.writeHead(200, headers);
      res.end(body);
      return;
    }

    // Static files
    if ((pathname === '/results' || pathname === '/results.html') && !isLocalAdminRequest(req)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Researcher console is only available locally.');
      return;
    }
    let filePath = pathname === '/' ? '/index.html' : pathname === '/results' ? '/results.html' : pathname;
    const resolved = path.resolve(PUBLIC_DIR, `.${filePath}`);
    if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(resolved).pipe(res);
  });

  server.on('close', () => {
    try { db.close(); } catch { /* ignore */ }
  });

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const server = createSurveyServer(DB_PATH);
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Part A Survey server running at http://127.0.0.1:${PORT}`);
    console.log(`Results dashboard available at http://127.0.0.1:${PORT}/results`);
    console.log(`SQLite storage: ${DB_PATH}`);
  });
}
