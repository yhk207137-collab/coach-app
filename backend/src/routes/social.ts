import path from 'path';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { asyncRouter } from '../lib/asyncRouter';
import { requireAuth, requireCoach } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { UPLOAD_DIR } from '../lib/uploads';
import { dropFile, keepFile, relOf } from '../lib/fileStore';
import { addDays, buildPlan, DAY_RE, israelDay } from '../services/social';

const router = asyncRouter();
router.use(requireAuth, requireCoach);

const upload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_, f, cb) => cb(null, `${uuidv4()}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 300 * 1024 * 1024 },
  fileFilter: (_, f, cb) => cb(null, /^(image|video)\//.test(f.mimetype) || f.mimetype === 'application/pdf'),
});

const PLATFORMS = ['WHATSAPP', 'LINKEDIN'];
function fields(body: any) {
  const data: Record<string, any> = {};
  if (PLATFORMS.includes(body.platform)) data.platform = body.platform;
  if (DAY_RE.test(String(body.day || ''))) data.day = String(body.day);
  if (body.text !== undefined) data.text = String(body.text).slice(0, 10000);
  if (body.notes !== undefined) data.notes = String(body.notes).slice(0, 2000) || null;
  if (body.views !== undefined) {
    const n = parseInt(String(body.views), 10);
    data.views = Number.isFinite(n) && n >= 0 ? n : null;
  }
  if (body.posted !== undefined) {
    data.posted = body.posted === true || body.posted === 'true';
    data.postedAt = data.posted ? new Date() : null;
  }
  return data;
}
const fileFields = (f?: Express.Multer.File) => (f ? { fileUrl: `/uploads/${f.filename}`, fileName: f.originalname, fileType: f.mimetype } : {});
function removeFile(url: string | null) {
  if (!url?.startsWith('/uploads/')) return;
  dropFile(relOf(url)).catch(() => {});
}
const keep = async (f?: Express.Multer.File) => {
  if (f) await keepFile(f.filename, f.mimetype).catch((e) => console.error('[FILES] keep failed', e?.message || e));
};

// Everything from `from` to `to` (Israel days). Default: 60 days back to 40 ahead.
router.get('/', async (req, res) => {
  const today = israelDay(new Date());
  const from = DAY_RE.test(String(req.query.from || '')) ? String(req.query.from) : addDays(today, -60);
  const to = DAY_RE.test(String(req.query.to || '')) ? String(req.query.to) : addDays(today, 40);
  const posts = await prisma.socialPost.findMany({ where: { day: { gte: from, lte: to } }, orderBy: [{ day: 'asc' }, { platform: 'desc' }, { createdAt: 'asc' }] });
  res.json({ today, from, to, posts });
});

router.post('/', upload.single('file'), async (req, res) => {
  await keep(req.file);
  const data = fields(req.body || {});
  if (!data.platform) return res.status(400).json({ error: 'לא נבחרה רשת' });
  const post = await prisma.socialPost.create({ data: { platform: data.platform, day: data.day || israelDay(new Date()), ...data, planned: req.body?.planned === 'true' || req.body?.planned === true, ...fileFields(req.file) } });
  res.status(201).json(post);
});

router.put('/:id', upload.single('file'), async (req, res) => {
  const old = await prisma.socialPost.findUnique({ where: { id: req.params.id } });
  if (!old) return res.status(404).json({ error: 'לא נמצא' });
  await keep(req.file);
  const data = fields(req.body || {});
  // Marking "up" again keeps the first time it went up.
  if (data.posted && old.posted) delete data.postedAt;
  const removing = req.body?.removeFile === 'true' || req.body?.removeFile === true;
  if ((req.file || removing) && old.fileUrl) removeFile(old.fileUrl);
  const post = await prisma.socialPost.update({ where: { id: old.id }, data: { ...data, ...(req.file ? fileFields(req.file) : removing ? { fileUrl: null, fileName: null, fileType: null } : {}) } });
  res.json(post);
});

router.delete('/:id', async (req, res) => {
  const old = await prisma.socialPost.findUnique({ where: { id: req.params.id } });
  if (!old) return res.status(404).json({ error: 'לא נמצא' });
  await prisma.socialPost.delete({ where: { id: old.id } });
  removeFile(old.fileUrl);
  res.json({ ok: true });
});

// Empty places for 30 days: WhatsApp Sunday to Thursday, LinkedIn Sunday, Tuesday and Thursday.
router.post('/plan', async (req, res) => {
  const start = DAY_RE.test(String(req.body?.start || '')) ? String(req.body.start) : israelDay(new Date());
  res.json(await buildPlan(start));
});

export default router;
