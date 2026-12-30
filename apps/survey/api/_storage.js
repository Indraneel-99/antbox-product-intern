import crypto from 'node:crypto';
import { put, list, get, del } from '@vercel/blob';

const PREFIX = 'responses/';

export function checkAdminAuth(req) {
  const expected = process.env.SURVEY_ADMIN_KEY;
  if (!expected) return true; // Local dev fallback only if unset
  const url = new URL(req.url || '/', 'http://localhost');
  const provided = String(req.headers['x-admin-key'] || url.searchParams.get('key') || '');
  if (!provided || provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

export function setCorsHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

export async function saveResponseRecord(canonicalRecord) {
  const shortId = crypto.randomBytes(4).toString('hex');
  const stamp = canonicalRecord.submittedAt.replace(/[:.]/g, '-');
  const pathname = `${PREFIX}${stamp}_${shortId}.json`;
  const payload = { ...canonicalRecord, submissionId: shortId, blobPathname: pathname };

  await put(pathname, JSON.stringify(payload), {
    access: 'private',
    contentType: 'application/json',
    addRandomSuffix: false,
  });

  return payload;
}

export async function listAllResponseRecords() {
  const allBlobs = [];
  let cursor;
  do {
    const page = await list({ prefix: PREFIX, limit: 500, cursor });
    allBlobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  const loaded = await Promise.all(
    allBlobs.map(async (b) => {
      try {
        const res = await get(b.pathname, { access: 'private' });
        if (!res || res.statusCode !== 200 || !res.stream) return null;
        const text = await new Response(res.stream).text();
        const parsed = JSON.parse(text);
        return { ...parsed, blobPathname: b.pathname };
      } catch {
        return null;
      }
    })
  );

  const valid = loaded
    .filter(Boolean)
    .sort((a, b) => String(a.submittedAt || '').localeCompare(String(b.submittedAt || '')));

  return valid.map((rec, idx) => ({
    ...rec,
    respondentId: `R${String(idx + 1).padStart(2, '0')}`,
  }));
}

export async function deleteResponseBlob(pathname) {
  if (!pathname || !pathname.startsWith(PREFIX) || pathname.includes('..')) {
    return false;
  }
  await del(pathname);
  return true;
}
