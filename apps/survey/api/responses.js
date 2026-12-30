import { validateSubmission, buildCanonicalRecord } from '../public/survey-engine.js';
import { checkAdminAuth, setCorsHeaders, saveResponseRecord, deleteResponseBlob } from './_storage.js';

export default async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const rawAnswers = body.answers || {};
      const validation = validateSubmission(rawAnswers);
      if (!validation.valid) {
        res.status(400).json({ error: validation.errors[0] || 'Please check your answers.', errors: validation.errors });
        return;
      }

      const canonical = buildCanonicalRecord(rawAnswers, {
        durationSec: body.durationSec,
        optionOrders: body.optionOrders,
      });

      const saved = await saveResponseRecord(canonical);
      res.status(201).json({
        ok: true,
        respondentId: saved.submissionId.toUpperCase(),
        ineligible: saved.ineligible,
      });
    } catch (err) {
      res.status(500).json({ error: 'Could not save your response. Please try again.' });
    }
    return;
  }

  if (req.method === 'DELETE') {
    if (!checkAdminAuth(req)) {
      res.status(401).json({ error: 'Valid researcher key required.' });
      return;
    }
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.searchParams.get('pathname') || '';
    const deleted = await deleteResponseBlob(pathname);
    res.status(deleted ? 200 : 400).json({ ok: deleted, deleted: pathname });
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
