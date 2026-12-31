import { analyzeResponses } from '../public/survey-engine.js';
import { checkAdminAuth, setCorsHeaders, listAllResponseRecords } from './_storage.js';

export default async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const isAdmin = checkAdminAuth(req);
    const records = await listAllResponseRecords();
    const analysis = analyzeResponses(records);
    const safeRecords = isAdmin
      ? records
      : records.map(({ blobPathname, ...publicRecord }) => publicRecord);

    res.status(200).json({ analysis, records: safeRecords, isAdmin });
  } catch (err) {
    res.status(500).json({ error: 'Could not load responses from storage.' });
  }
}
