// Client documents are not public files: they open only through a short-lived signed link,
// which the app asks for while logged in (GET /api/documents/:id/open).
import crypto from 'crypto';

const TTL_SECONDS = 10 * 60;
const key = () => `doc-link:${process.env.JWT_SECRET || 'dev'}`;
const sign = (id: string, exp: number) => crypto.createHmac('sha256', key()).update(`${id}.${exp}`).digest('base64url');

export function signedDocUrl(id: string) {
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  return `/api/documents/file/${encodeURIComponent(id)}?e=${exp}&s=${sign(id, exp)}`;
}

export function validDocLink(id: string, e: unknown, s: unknown) {
  const exp = parseInt(String(e || ''), 10);
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const want = Buffer.from(sign(id, exp));
  const got = Buffer.from(String(s || ''));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
