import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { prisma } from '../lib/prisma';
import { requireAuth, requireCoach, AuthRequest } from '../middleware/auth';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import { UPLOAD_DIR } from '../lib/uploads';
import { dropFile, ensureLocal, keepFile, relOf } from '../lib/fileStore';
import { signedDocUrl, validDocLink } from '../lib/docLinks';

const router = Router();

// Client documents live in their own folder, which is never served as a public file (see index.ts).
const DOCS_DIR = path.join(UPLOAD_DIR, 'docs');
fs.mkdirSync(DOCS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: DOCS_DIR,
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${uuidv4()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: parseInt(process.env.MAX_FILE_SIZE || '52428800') },
  fileFilter: (_, file, cb) => {
    const allowed = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'image/jpeg', 'image/png', 'image/gif', 'image/webp',
      'audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/webm',
      'video/mp4', 'video/webm',
    ];
    cb(null, allowed.includes(file.mimetype));
  },
});

router.post('/upload', requireAuth, requireCoach, upload.single('file'), async (req: AuthRequest, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    await keepFile(`docs/${req.file.filename}`, req.file.mimetype).catch((e) => console.error('[FILES] keep failed', e?.message || e));
    const { clientId, summaryId } = req.body;

    const doc = await prisma.document.create({
      data: {
        clientId,
        summaryId: summaryId || undefined,
        name: req.file.originalname,
        mimeType: req.file.mimetype,
        url: `/uploads/docs/${req.file.filename}`,
        size: req.file.size,
      },
    });

    res.status(201).json(doc);
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/client/:clientId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { clientId } = req.params;
    if (req.user?.role === 'CLIENT' && req.user.clientId !== clientId) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const docs = await prisma.document.findMany({
      where: { clientId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(docs);
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

router.delete('/:id', requireAuth, requireCoach, async (req: AuthRequest, res) => {
  try {
    const doc = await prisma.document.findUnique({ where: { id: req.params.id }, include: { client: { select: { id: true } } } });
    if (!doc) return res.status(404).json({ error: 'Not found' });

    await dropFile(relOf(doc.url)).catch(() => undefined);

    await prisma.document.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

// A link that opens the document for the next few minutes. Only for the coach, or the client it belongs to.
router.get('/:id/open', requireAuth, async (req: AuthRequest, res, next) => {
  try {
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } });
  if (!doc) return res.status(404).json({ error: 'Not found' });
  if (req.user?.role === 'CLIENT' && req.user.clientId !== doc.clientId) return res.status(403).json({ error: 'Forbidden' });
  res.json({ url: signedDocUrl(doc.id) });
  } catch (e) { next(e); }
});

// The file itself, through a signed link (no login header: a link opened in a new tab can't carry one).
router.get('/file/:id', async (req, res, next) => {
  try {
  if (!validDocLink(req.params.id, req.query.e, req.query.s)) return res.status(403).send('הקישור פג. פתח את המסמך שוב מתוך המערכת.');
  const doc = await prisma.document.findUnique({ where: { id: req.params.id } });
  const rel = doc ? relOf(doc.url) : null;
  if (!doc || !rel || !(await ensureLocal(rel).catch(() => false))) return res.status(404).send('הקובץ לא נמצא');
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Robots-Tag', 'noindex');
  res.type(doc.mimeType || 'application/octet-stream');
  res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.name)}`);
  res.sendFile(path.join(UPLOAD_DIR, rel));
  } catch (e) { next(e); }
});

export default router;
