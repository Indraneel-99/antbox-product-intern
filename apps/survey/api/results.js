import { analyzeResponses } from '../public/survey-engine.js';
import { checkAdminAuth, setCorsHeaders, listAllResponseRecords } from './_storage.js';

export default async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!checkAdminAuth(req)) {
    res.status(401).json({ error: 'Enter your researcher access key to view results.' });
    return;
  }

  try {
    const records = await listAllResponseRecords();
    const analysis = analyzeResponses(records);
    res.status(200).json({ analysis, records });
  } catch (err) {
    res.status(500).json({ error: 'Could not load responses from storage.' });
  }
}
