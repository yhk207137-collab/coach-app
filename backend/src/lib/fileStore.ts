// Every file under /uploads is also kept in the database (StoredFile + StoredFileChunk),
// because the server's disk is wiped on every deploy. The disk is only a fast copy:
// a file missing from it is written back from the database the first time it is asked for.
//
// Uploads are copied right after they are saved (keepFile), and a sweep every few minutes
// copies anything that was missed. Deleting a file deletes its copy (dropFile).
import fs from 'fs';
import path from 'path';
import { prisma } from './prisma';
import { UPLOAD_DIR } from './uploads';

const CHUNK = 4 * 1024 * 1024;
/** Not kept: files sent on WhatsApp and not filed yet, and half-written files. */
const skip = (rel: string) => rel.startsWith('inbox/') || rel.endsWith('.part');

/** "/uploads/a/b.jpg", "https://host/uploads/b.jpg" or "b.jpg" → "b.jpg" relative to UPLOAD_DIR, or null if outside it. */
export function relOf(urlOrPath: string | null | undefined): string | null {
  if (!urlOrPath) return null;
  let p = String(urlOrPath);
  try { if (/^https?:\/\//.test(p)) p = new URL(p).pathname; } catch { return null; }
  p = decodeURIComponent(p.split('?')[0]).replace(/^\/?uploads\//, '').replace(/^\/+/, '');
  const full = path.resolve(UPLOAD_DIR, p);
  if (!full.startsWith(UPLOAD_DIR + path.sep)) return null;
  return path.relative(UPLOAD_DIR, full).split(path.sep).join('/');
}

const busy = new Map<string, Promise<unknown>>();
const once = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
  const running = busy.get(key) as Promise<T> | undefined;
  if (running) return running;
  const p = fn().finally(() => busy.delete(key));
  busy.set(key, p);
  return p;
};

/** Copies a file from the disk into the database. Safe to call twice. */
export function keepFile(rel: string | null, mime?: string | null): Promise<void> {
  if (!rel || skip(rel)) return Promise.resolve();
  return once(`keep:${rel}`, async () => {
    const full = path.join(UPLOAD_DIR, rel);
    const st = await fs.promises.stat(full).catch(() => null);
    if (!st?.isFile()) return;
    const have = await prisma.storedFile.findUnique({ where: { name: rel } });
    if (have && have.size === st.size) return;
    await prisma.storedFileChunk.deleteMany({ where: { name: rel } });
    let idx = 0;
    const stream = fs.createReadStream(full, { highWaterMark: CHUNK });
    let pending = Buffer.alloc(0);
    for await (const piece of stream) {
      pending = Buffer.concat([pending, piece as Buffer]);
      while (pending.length >= CHUNK) {
        await prisma.storedFileChunk.create({ data: { name: rel, idx: idx++, data: pending.subarray(0, CHUNK) } });
        pending = pending.subarray(CHUNK);
      }
    }
    if (pending.length || idx === 0) await prisma.storedFileChunk.create({ data: { name: rel, idx: idx++, data: pending } });
    // Recorded last: a file is "kept" only once all of its pieces are in.
    await prisma.storedFile.upsert({ where: { name: rel }, create: { name: rel, size: st.size, mime: mime || null }, update: { size: st.size, mime: mime || undefined } });
  });
}

/** Makes sure the file is on the disk, writing it back from the database if needed. False if it exists nowhere. */
export function ensureLocal(rel: string | null): Promise<boolean> {
  if (!rel) return Promise.resolve(false);
  const full = path.join(UPLOAD_DIR, rel);
  if (fs.existsSync(full)) return Promise.resolve(true);
  return once(`restore:${rel}`, async () => {
    if (!(await prisma.storedFile.findUnique({ where: { name: rel } }))) return false;
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    const tmp = `${full}.${process.pid}.part`;
    const out = fs.createWriteStream(tmp);
    try {
      for (let idx = 0; ; idx++) {
        const c = await prisma.storedFileChunk.findUnique({ where: { name_idx: { name: rel, idx } } });
        if (!c) break;
        if (!out.write(c.data)) await new Promise<void>((r) => out.once('drain', () => r()));
      }
      await new Promise<void>((res, rej) => out.end((err?: Error | null) => (err ? rej(err) : res())));
      await fs.promises.rename(tmp, full);
      return true;
    } catch (err) {
      out.destroy();
      await fs.promises.unlink(tmp).catch(() => undefined);
      throw err;
    }
  });
}

/** Deletes a file from the disk and from the database. */
export async function dropFile(rel: string | null) {
  if (!rel) return;
  await fs.promises.unlink(path.join(UPLOAD_DIR, rel)).catch(() => undefined);
  await prisma.storedFile.deleteMany({ where: { name: rel } });
  await prisma.storedFileChunk.deleteMany({ where: { name: rel } });
}

async function* walk(dir: string): AsyncGenerator<string> {
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [] as fs.Dirent[])) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (e.isFile()) yield path.relative(UPLOAD_DIR, full).split(path.sep).join('/');
  }
}

/** Copies every file on the disk that the database does not have yet. */
export async function sweepUploads() {
  const known = new Map((await prisma.storedFile.findMany({ select: { name: true, size: true } })).map((f) => [f.name, f.size]));
  let copied = 0;
  for await (const rel of walk(UPLOAD_DIR)) {
    if (skip(rel)) continue;
    const st = await fs.promises.stat(path.join(UPLOAD_DIR, rel)).catch(() => null);
    // Still being written by an upload in progress: next time.
    if (!st || Date.now() - st.mtimeMs < 30_000 || known.get(rel) === st.size) continue;
    await keepFile(rel).then(() => copied++).catch((err) => console.error('[FILES] could not keep', rel, err?.message || err));
  }
  if (copied) console.log(`[FILES] kept ${copied} file(s) in the database`);
}

/**
 * Express middleware for /uploads: client documents are never served from here (they open through a
 * signed link, routes/documents.ts); any other missing file is brought back from the database first.
 */
export function restoreMissing(req: { path: string }, res: { sendStatus: (n: number) => unknown }, next: (err?: unknown) => void) {
  const rel = relOf(req.path);
  if (!rel || skip(rel)) return next();
  if (rel.startsWith('docs/')) return void res.sendStatus(404);
  // Documents uploaded before they had their own folder sit at the top level, next to public files.
  const check = rel.includes('/') ? Promise.resolve(false) : prisma.document.count({ where: { url: `/uploads/${rel}` } }).then((n) => n > 0);
  check.then((isDoc) => {
    if (isDoc) return void res.sendStatus(404);
    return ensureLocal(rel).then(() => next(), (err) => { console.error('[FILES] restore failed', rel, err?.message || err); next(); });
  }, () => next());
}

