import { prisma } from '../lib/prisma';
import { asyncRouter } from '../lib/asyncRouter';
import { requireAuth, requireCoach } from '../middleware/auth';
import { QUESTIONNAIRES, defFor, isKind, storedKind } from '../data/introQuestionnaire';
import { newToken, cleanAnswers, countAnswered, pdfFor, emailOwner, emailClient, questionnaireLink, inviteText, Answers } from '../services/questionnaire';


const sendPdf = (res: any, file: { buffer: Buffer; filename: string }, inline: boolean) => {
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="questionnaire.pdf"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.set('Cache-Control', 'no-store');
  res.send(file.buffer);
};

// ── /api/questionnaires (the owner) ─────────────────────────────────────────

const router = asyncRouter();
router.use(requireAuth, requireCoach);

router.get('/definitions', (_req, res) => { res.json({ ...QUESTIONNAIRES, nonprofit: defFor(storedKind('nonprofit')) }); });

router.get('/client/:clientId', async (req, res) => {
  const list = await prisma.questionnaire.findMany({ where: { clientId: req.params.clientId }, orderBy: { createdAt: 'desc' } });
  const withLinks = await Promise.all(list.map(async (q) => { const def = defFor(q.kind); return { ...q, kind: def.kind, label: def.label, count: def.count, link: await questionnaireLink(q.token) }; }));
  res.json(withLinks);
});

// A new link for the client, for a business or a nonprofit (an unanswered one of the same kind is reused, so a second click does not make two).
router.post('/', async (req, res) => {
  const clientId = String(req.body?.clientId || '');
  const client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) return res.status(404).json({ error: 'לקוח לא נמצא' });
  const kind = storedKind(isKind(req.body?.kind) ? req.body.kind : 'business');
  const def = defFor(kind);
  const fresh = req.body?.fresh === true;
  let q = fresh ? null : await prisma.questionnaire.findFirst({ where: { clientId, kind, status: { not: 'SUBMITTED' } }, orderBy: { createdAt: 'desc' } });
  if (!q) q = await prisma.questionnaire.create({ data: { clientId, kind, token: newToken() } });
  const link = await questionnaireLink(q.token);
  res.json({ ...q, kind: def.kind, link, whatsappText: inviteText(def, client.fullName.trim().split(/\s+/)[0], link) });
});

router.get('/:id', async (req, res) => {
  const q = await prisma.questionnaire.findUnique({ where: { id: req.params.id }, include: { client: { select: { id: true, fullName: true, businessName: true } } } });
  if (!q) return res.status(404).json({ error: 'לא נמצא' });
  res.json({ ...q, link: await questionnaireLink(q.token), definition: defFor(q.kind) });
});

router.post('/:id/email-client', async (req, res) => {
  try {
    await emailClient(req.params.id);
    res.json({ ok: true });
  } catch (e: any) {
    const m = String(e?.message || e);
    // Until the sending domain is verified, the mail service sends only to the account's own address.
    const notReady = /SMTP_PASS|not configured|403|testing emails|verify a domain|domain is not verified/i.test(m);
    res.status(502).json({ error: notReady
      ? 'המערכת עוד לא מוגדרת לשלוח מיילים ללקוחות. אפשר לשלוח מהמייל שלך בכפתור "מהמייל שלי", או בוואטסאפ.'
      : `המייל לא נשלח: ${m}` });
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
const OWNER_EMAIL_GAP_MS = 5 * 60_000;

const byToken = (token: unknown) =>
  prisma.questionnaire.findUnique({ where: { token: String(token || '').slice(0, 60) }, include: { client: { select: { fullName: true, businessName: true } } } });

questionnairePublicRouter.get('/:token', async (req, res) => {
  const q = await byToken(req.params.token);
  if (!q) return res.status(404).json({ error: 'not-found' });
  // A long nonprofit questionnaire nobody has answered yet opens as the short one, on the same link. It moves only here,
  // on opening, so a long page already open on someone's screen keeps saving under its own question numbers.
  if (q.kind === 'nonprofit' && q.status !== 'SUBMITTED' && !q.answered) {
    const kind = storedKind('nonprofit');
    const moved = await prisma.questionnaire.updateMany({ where: { id: q.id, kind: 'nonprofit', answered: 0, status: { not: 'SUBMITTED' } }, data: { kind } });
    if (moved.count) q.kind = kind;
  }
  if (!q.openedAt) await prisma.questionnaire.update({ where: { id: q.id }, data: { openedAt: new Date(), status: q.status === 'SENT' ? 'OPENED' : q.status } });
  const ans = (q.answers || {}) as Answers;
  res.set('Cache-Control', 'no-store');
  res.json({
    definition: defFor(q.kind),
    answers: { biz: ans.biz || q.client.businessName || '', name: ans.name || q.client.fullName || '', a: ans.a || {} },
    submittedAt: q.submittedAt,
  });
});

// Kept as they type, so they can stop and continue later, also from another device.
questionnairePublicRouter.put('/:token', async (req, res) => {
  const q = await byToken(req.params.token);
  if (!q) return res.status(404).json({ error: 'not-found' });
  const ans = cleanAnswers(defFor(q.kind), req.body);
  await prisma.questionnaire.update({ where: { id: q.id }, data: { answers: ans as any, answered: countAnswered(defFor(q.kind), ans) } });
  res.json({ ok: true });
});

questionnairePublicRouter.post('/:token/submit', async (req, res) => {
  const q = await byToken(req.params.token);
  if (!q) return res.status(404).json({ error: 'not-found' });
  const def = defFor(q.kind);
  const ans = cleanAnswers(def, req.body);
  const answered = countAnswered(def, ans);
  if (!answered) return res.status(400).json({ error: 'empty' });
  if (!ans.biz) return res.status(400).json({ error: 'no-biz' });
  await prisma.questionnaire.update({ where: { id: q.id }, data: { answers: ans as any, answered, status: 'SUBMITTED', submittedAt: new Date() } });
  // Sending again within a few minutes updates the answers without another email, so a link cannot flood the owner's inbox.
  if (q.emailedAt && Date.now() - q.emailedAt.getTime() < OWNER_EMAIL_GAP_MS) return res.json({ ok: true });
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
