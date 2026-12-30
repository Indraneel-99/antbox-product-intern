import { analyzeResponses, exportRecordsToCsv } from '../public/survey-engine.js';
import { checkAdminAuth, setCorsHeaders, listAllResponseRecords } from './_storage.js';

export default async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!checkAdminAuth(req)) {
    res.status(401).json({ error: 'Valid researcher key required.' });
    return;
  }

  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const format = (url.searchParams.get('format') || 'csv').toLowerCase();
    const records = await listAllResponseRecords();

    if (format === 'json') {
      const analysis = analyzeResponses(records);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="part-a-survey-responses.json"');
      res.status(200).send(JSON.stringify({ analysis, records }, null, 2));
      return;
    }

    const csv = exportRecordsToCsv(records);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="part-a-survey-responses.csv"');
    res.status(200).send(csv);
  } catch (err) {
    res.status(500).json({ error: 'Could not export survey responses.' });
  }
}
