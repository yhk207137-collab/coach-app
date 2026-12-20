// Partnerships (שיתופי פעולה): categories, people, what was said, what was agreed.
import { asyncRouter } from '../lib/asyncRouter';
import { requireAuth, requireCoach } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { DEAL_KINDS, STAGES, ensureCategories, logActivity, partnerInclude, partnersOverview, pitchFor, type Stage } from '../services/partners';

const router = asyncRouter();
router.use(requireAuth, requireCoach);

const str = (v: unknown, max = 500) => (v === undefined ? undefined : String(v ?? '').trim().slice(0, max) || null);
const date = (v: unknown) => {
  if (v === undefined) return undefined;
  if (!v) return null;
  const d = new Date(String(v));
  return isNaN(+d) ? undefined : d;
};
const num = (v: unknown) => {
  if (v === undefined) return undefined;
  if (v === '' || v === null) return null;
  const n = parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
const stageOf = (v: unknown) => ((STAGES as readonly string[]).includes(String(v)) ? (String(v) as Stage) : undefined);

function partnerFields(b: any) {
  const d: Record<string, any> = {
    name: str(b.name, 200), org: str(b.org, 200), role: str(b.role, 200), phone: str(b.phone, 40), email: str(b.email, 200),
    source: str(b.source, 500), notes: str(b.notes, 10000), nextStep: str(b.nextStep, 500), nextDate: date(b.nextDate),
    stage: stageOf(b.stage),
    categoryId: b.categoryId === undefined ? undefined : b.categoryId || null,
    hot: b.hot === undefined ? undefined : !!b.hot,
  };
  for (const k of Object.keys(d)) if (d[k] === undefined) delete d[k];
  return d;
}

// ── Overview and lists ──────────────────────────────────────────────────────
router.get('/overview', async (_req, res) => {
  await ensureCategories();
  res.json(await partnersOverview());
});

router.get('/categories', async (_req, res) => {
  await ensureCategories();
  const cats = await prisma.partnerCategory.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], include: { partners: { select: { stage: true } } } });
  res.json(cats.map(({ partners, ...c }) => ({
    ...c,
    count: partners.length,
    live: partners.filter((p) => ['TALKING', 'AGREED', 'ACTIVE'].includes(p.stage)).length,
  })));
});

router.post('/categories', async (req, res) => {
  const name = str(req.body?.name, 200);
  if (!name) return res.status(400).json({ error: 'חסר שם לתחום' });
  const last = await prisma.partnerCategory.aggregate({ _max: { order: true } });
  res.status(201).json(await prisma.partnerCategory.create({ data: { name, why: str(req.body.why, 2000), pitch: str(req.body.pitch, 2000), order: (last._max.order ?? -1) + 1 } }));
});

router.put('/categories/:id', async (req, res) => {
  const data: Record<string, any> = { name: str(req.body?.name, 200), why: str(req.body?.why, 2000), pitch: str(req.body?.pitch, 2000) };
  for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
  if (data.name === null) return res.status(400).json({ error: 'חסר שם לתחום' });
  res.json(await prisma.partnerCategory.update({ where: { id: req.params.id }, data }));
});

router.delete('/categories/:id', async (req, res) => {
  // Its people stay, without a category.
  await prisma.partnerCategory.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
});

router.get('/', async (_req, res) => {
  const list = await prisma.partner.findMany({
    orderBy: [{ hot: 'desc' }, { updatedAt: 'desc' }],
    include: {
      category: { select: { id: true, name: true } },
      activities: { orderBy: { at: 'desc' }, take: 1, select: { text: true, at: true, kind: true } },
      _count: { select: { referrals: true, deals: { where: { done: false } } } },
    },
  });
  res.json(list);
});

// ── One partner ─────────────────────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  const p = await prisma.partner.findUnique({ where: { id: req.params.id }, include: partnerInclude });
  if (!p) return res.status(404).json({ error: 'לא נמצא' });
  res.json({ ...p, pitch: pitchFor(p.category?.pitch, p.name) });
});

router.post('/', async (req, res) => {
  const data = partnerFields(req.body || {});
  if (!data.name) return res.status(400).json({ error: 'חסר שם' });
  const p = await prisma.partner.create({ data: data as any });
  res.status(201).json(p);
});

router.put('/:id', async (req, res) => {
  const data = partnerFields(req.body || {});
  if (data.name === null) return res.status(400).json({ error: 'חסר שם' });
  res.json(await prisma.partner.update({ where: { id: req.params.id }, data }));
});

router.delete('/:id', async (req, res) => {
  await prisma.partner.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
});

// What was said. Optionally the next step and a new stage, in the same go.
router.post('/:id/activities', async (req, res) => {
  const text = str(req.body?.text, 5000);
  if (!text) return res.status(400).json({ error: 'מה היה בשיחה?' });
  const a = await logActivity(req.params.id, {
    kind: req.body.kind, text, at: date(req.body.at) || undefined,
    nextStep: str(req.body.nextStep, 500), nextDate: date(req.body.nextDate), stage: stageOf(req.body.stage),
  });
  if (!a) return res.status(404).json({ error: 'לא נמצא' });
  res.status(201).json(a);
});

router.delete('/:id/activities/:aid', async (req, res) => {
  await prisma.partnerActivity.deleteMany({ where: { id: req.params.aid, partnerId: req.params.id } });
  res.json({ ok: true });
});

// What was agreed.
function dealFields(b: any) {
  const d: Record<string, any> = {
    side: b.side === undefined ? undefined : b.side === 'THEM' ? 'THEM' : 'ME',
    kind: b.kind === undefined ? undefined : (DEAL_KINDS as readonly string[]).includes(b.kind) ? b.kind : 'OTHER',
    text: str(b.text, 2000), amount: num(b.amount), dueDate: date(b.dueDate),
    clientId: b.clientId === undefined ? undefined : b.clientId || null,
  };
  if (b.done !== undefined) { d.done = !!b.done; d.doneAt = d.done ? new Date() : null; }
  for (const k of Object.keys(d)) if (d[k] === undefined) delete d[k];
  return d;
}

router.post('/:id/deals', async (req, res) => {
  const data = dealFields({ side: 'ME', kind: 'OTHER', ...(req.body || {}) });
  if (!data.text) return res.status(400).json({ error: 'מה סיכמתם?' });
  const p = await prisma.partner.findUnique({ where: { id: req.params.id } });
  if (!p) return res.status(404).json({ error: 'לא נמצא' });
  const deal = await prisma.partnerDeal.create({ data: { ...(data as any), partnerId: p.id } });
  // Agreeing on something moves an early-stage partner to "סיכמנו".
  if (['TARGET', 'CONTACTED', 'TALKING'].includes(p.stage)) await prisma.partner.update({ where: { id: p.id }, data: { stage: 'AGREED' } });
  res.status(201).json(deal);
});

router.put('/:id/deals/:did', async (req, res) => {
  const data = dealFields(req.body || {});
  if (data.text === null) return res.status(400).json({ error: 'מה סיכמתם?' });
  const r = await prisma.partnerDeal.updateMany({ where: { id: req.params.did, partnerId: req.params.id }, data });
  if (!r.count) return res.status(404).json({ error: 'לא נמצא' });
  res.json({ ok: true });
});

router.delete('/:id/deals/:did', async (req, res) => {
  await prisma.partnerDeal.deleteMany({ where: { id: req.params.did, partnerId: req.params.id } });
  res.json({ ok: true });
});

// A client who came through this partner (or no longer: clientId with remove=true).
router.post('/:id/referrals', async (req, res) => {
  const clientId = String(req.body?.clientId || '');
  if (!clientId) return res.status(400).json({ error: 'לא נבחר לקוח' });
  await prisma.client.update({ where: { id: clientId }, data: { referredById: req.body.remove ? null : req.params.id } });
  if (!req.body.remove) {
    const p = await prisma.partner.findUnique({ where: { id: req.params.id } });
    if (p && ['TARGET', 'CONTACTED', 'TALKING', 'AGREED'].includes(p.stage)) await prisma.partner.update({ where: { id: p.id }, data: { stage: 'ACTIVE' } });
  }
  res.json({ ok: true });
});

export default router;
