import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { requireAuth, requireCoach } from '../middleware/auth';

const router = Router();

// Public: get a single setting by key (e.g. logo for client-facing pages)
// Open without login, for the quote page clients see. Only these: other settings hold secrets (Google connections and more).
const PUBLIC_KEYS = ['companyLogo', 'letterhead'];
router.get('/public/:key', async (req, res) => {
  if (!PUBLIC_KEYS.includes(req.params.key)) return res.status(404).json({ error: 'לא נמצא' });
  try {
    const setting = await prisma.setting.findUnique({ where: { key: req.params.key } });
    res.json({ value: setting?.value ?? null });
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

// What happened on phones that tried to add the software to the home screen.
router.get('/install-reports', requireAuth, requireCoach, async (_req, res) => {
  try {
    res.json(await prisma.installReport.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }));
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/:key', requireAuth, requireCoach, async (req, res) => {
  try {
    const setting = await prisma.setting.findUnique({ where: { key: req.params.key } });
    res.json({ value: setting?.value ?? null });
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

router.put('/:key', requireAuth, requireCoach, async (req, res) => {
  try {
    const { value } = req.body;
    if (value === null || value === undefined) {
      await prisma.setting.deleteMany({ where: { key: req.params.key } });
      return res.json({ ok: true });
    }
    const setting = await prisma.setting.upsert({
      where: { key: req.params.key },
      update: { value },
      create: { key: req.params.key, value },
    });
    res.json(setting);
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

export default router;
