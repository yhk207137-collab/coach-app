import { prisma } from '../lib/prisma';
import { asyncRouter } from '../lib/asyncRouter';
import { requireAuth, requireCoach } from '../middleware/auth';
import { INTRO_PARTS, INTRO_TITLE, INTRO_SUBTITLE, INTRO_COUNT } from '../data/introQuestionnaire';
import { newToken, cleanAnswers, countAnswered, pdfFor, emailOwner, emailClient, questionnaireLink, inviteText, Answers } from '../services/questionnaire';

const definition = { title: INTRO_TITLE, subtitle: INTRO_SUBTITLE, count: INTRO_COUNT, parts: INTRO_PARTS };

const sendPdf = (res: any, file: { buffer: Buffer; filename: string }, inline: boolean) => {
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="questionnaire.pdf"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.set('Cache-Control', 'no-store');
  res.send(file.buffer);
};

// ── /api/questionnaires (the owner) ─────────────────────────────────────────

const router = asyncRouter();
router.use(requireAuth, requireCoach);

router.get('/definition', (_req, res) => { res.json(definition); });

router.get('/client/:clientId', async (req, res) => {
  const list = await prisma.questionnaire.findMany({ where: { clientId: req.params.clientId }, orderBy: { createdAt: 'desc' } });
  const withLinks = await Promise.all(list.map(async (q) => ({ ...q, link: await questionnaireLink(q.token) })));
  res.json(withLinks);
});

// A new link for the client (the previous unanswered one is reused, so a second click does not make two).
router.post('/', async (req, res) => {
  const clientId = String(req.body?.clientId || '');
  const client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) return res.status(404).json({ error: 'לקוח לא נמצא' });
  const fresh = req.body?.fresh === true;
  let q = fresh ? null : await prisma.questionnaire.findFirst({ where: { clientId, status: { not: 'SUBMITTED' } }, orderBy: { createdAt: 'desc' } });
  if (!q) q = await prisma.questionnaire.create({ data: { clientId, token: newToken() } });
  const link = await questionnaireLink(q.token);
  res.json({ ...q, link, whatsappText: inviteText(client.fullName.trim().split(/\s+/)[0], link) });
});

router.get('/:id', async (req, res) => {
  const q = await prisma.questionnaire.findUnique({ where: { id: req.params.id }, include: { client: { select: { id: true, fullName: true, businessName: true } } } });
  if (!q) return res.status(404).json({ error: 'לא נמצא' });
  res.json({ ...q, link: await questionnaireLink(q.token), definition });
});

router.post('/:id/email-client', async (req, res) => {
  try {
    await emailClient(req.params.id);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(502).json({ error: `המייל לא נשלח: ${e?.message || e}` });
  }
});

router.post('/:id/email-me', async (req, res) => {
  try {
    await emailOwner(req.params.id);
    await prisma.questionnaire.update({ where: { id: req.params.id }, data: { emailedAt: new Date(), emailError: null } });
    res.json({ ok: true });
  } catch (e: any) {
    res.status(502).json({ error: `המייל לא נשלח: ${e?.message || e}` });
  }
});

router.get('/:id/pdf', async (req, res) => {
  const file = await pdfFor(req.params.id);
  if (!file) return res.status(404).json({ error: 'לא נמצא' });
  sendPdf(res, file, req.query.inline === '1');
});

router.delete('/:id', async (req, res) => {
  await prisma.questionnaire.delete({ where: { id: req.params.id } }).catch(() => null);
  res.json({ ok: true });
});

export default router;

// ── /api/public/q (the client, by the secret link) ──────────────────────────

export const questionnairePublicRouter = asyncRouter();

const byToken = (token: unknown) =>
  prisma.questionnaire.findUnique({ where: { token: String(token || '').slice(0, 60) }, include: { client: { select: { fullName: true, businessName: true } } } });

questionnairePublicRouter.get('/:token', async (req, res) => {
  const q = await byToken(req.params.token);
  if (!q) return res.status(404).json({ error: 'not-found' });
  if (!q.openedAt) await prisma.questionnaire.update({ where: { id: q.id }, data: { openedAt: new Date(), status: q.status === 'SENT' ? 'OPENED' : q.status } });
  const ans = (q.answers || {}) as Answers;
  res.set('Cache-Control', 'no-store');
  res.json({
    definition,
    answers: { biz: ans.biz || q.client.businessName || '', name: ans.name || q.client.fullName || '', a: ans.a || {} },
    submittedAt: q.submittedAt,
  });
});

// Kept as they type, so they can stop and continue later, also from another device.
questionnairePublicRouter.put('/:token', async (req, res) => {
  const q = await byToken(req.params.token);
  if (!q) return res.status(404).json({ error: 'not-found' });
  const ans = cleanAnswers(req.body);
  await prisma.questionnaire.update({ where: { id: q.id }, data: { answers: ans as any, answered: countAnswered(ans) } });
  res.json({ ok: true });
});

questionnairePublicRouter.post('/:token/submit', async (req, res) => {
  const q = await byToken(req.params.token);
  if (!q) return res.status(404).json({ error: 'not-found' });
  const ans = cleanAnswers(req.body);
  const answered = countAnswered(ans);
  if (!answered) return res.status(400).json({ error: 'empty' });
  if (!ans.biz) return res.status(400).json({ error: 'no-biz' });
  await prisma.questionnaire.update({ where: { id: q.id }, data: { answers: ans as any, answered, status: 'SUBMITTED', submittedAt: new Date() } });
  // The answers are saved; the email to the owner is a copy and does not fail the client's send.
  try {
    await emailOwner(q.id);
    await prisma.questionnaire.update({ where: { id: q.id }, data: { emailedAt: new Date(), emailError: null } });
  } catch (e: any) {
    console.error('[QUESTIONNAIRE] owner email failed:', e?.message || e);
    await prisma.questionnaire.update({ where: { id: q.id }, data: { emailError: String(e?.message || e).slice(0, 500) } });
  }
  res.json({ ok: true });
});
