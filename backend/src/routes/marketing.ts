import crypto from 'crypto';
import { Request } from 'express';
import { asyncRouter } from '../lib/asyncRouter';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { requireAuth, requireCoach, AuthRequest } from '../middleware/auth';
import { UPLOAD_DIR } from '../lib/uploads';
import { dropFile, keepFile, relOf } from '../lib/fileStore';
import { sendEmail, sendingDomainStatus, EmailError, fromEmailAddress } from '../lib/email';
import { STARTERS, StarterKey } from '../services/emailStarters';
import { gmailConnectUrl } from '../services/gmailInbox';
import { widgetToken } from '../services/liveWidget';
import { getAlertSettings } from '../services/alerts';
import { shortGuideMailto, GUIDE_MAIL_SHORT, shortLinkHtml, shortLinkText } from '../services/guideMailLink';
import { guideMailStatus, processGuideMailRequests, guideMailto, guideMailButtonHtml, guideMailText, guideMailButtonPreview, guideMailSchedule, approveSuggestion, dismissSuggestion, noConsentCounts, askConsentFromRequesters, askConsentFromOne, noConsentPeople } from '../services/guideMail';
import {
  getMarketingSettings, saveMarketingSettings, getBaseUrl, buildForSend, audienceWhere,
  startCampaign, sameSubjectCampaigns, resumeCampaign, STOPPED, statsByCampaign, emptyStats, getWelcomeCampaign, DAILY_LIMIT, sentInLast24h, processQueue,
  campaignAttachments, videoLinkTest,
  guideRequestsSince, requestedAt, guideCheck, sendGuideAgain,
} from '../services/marketing';
import { withCrm, contactToLead } from '../services/crmFlow';

const router = asyncRouter();
router.use(requireAuth, requireCoach);

const INVISIBLE = /[​-‏‪-‮⁦-⁩﻿\s]/g;
export const normalizeEmail = (v: unknown) => String(v ?? '').replace(INVISIBLE, '').toLowerCase();
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;
const cleanTag = (t: unknown) => String(t ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
const cleanTags = (v: unknown) =>
  [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(cleanTag).filter(Boolean))];
const str = (v: unknown, max: number) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

// ── Contacts ────────────────────────────────────────────────────────────────

function contactFilter(q: Request['query']): Prisma.ContactWhereInput {
  const where: Prisma.ContactWhereInput = {};
  const search = String(q.q || '').trim();
  if (search) {
    where.OR = [
      { email: { contains: search, mode: 'insensitive' } },
      { name: { contains: search, mode: 'insensitive' } },
      { phone: { contains: search } },
    ];
  }
  if (q.status && ['SUBSCRIBED', 'UNSUBSCRIBED', 'BOUNCED', 'COMPLAINED', 'NO_CONSENT'].includes(String(q.status))) {
    where.status = String(q.status) as any;
  }
  if (q.tag) where.tags = { has: String(q.tag) };
  if (q.source) where.source = String(q.source);
  return where;
}

router.get('/contacts', async (req, res) => {
  const page = Math.max(1, parseInt(String(req.query.page || '1')));
  const pageSize = Math.min(200, Math.max(10, parseInt(String(req.query.pageSize || '50'))));
  const where = contactFilter(req.query);
  const [items, total] = await Promise.all([
    prisma.contact.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.contact.count({ where }),
  ]);
  res.json({ items: await withCrm(items), total, page, pageSize });
});

router.get('/contacts/stats', async (_req, res) => {
  const monthStart = new Date(Date.now() - 30 * 24 * 3600_000);
  const [total, subscribed, unsubscribed, bounced, newThisMonth, tagRows, sourceRows] = await Promise.all([
    prisma.contact.count(),
    prisma.contact.count({ where: { status: 'SUBSCRIBED' } }),
    prisma.contact.count({ where: { status: { in: ['UNSUBSCRIBED', 'COMPLAINED'] } } }),
    prisma.contact.count({ where: { status: 'BOUNCED' } }),
    prisma.contact.count({ where: { createdAt: { gte: monthStart } } }),
    prisma.$queryRaw<{ tag: string; count: number }[]>`SELECT t AS tag, count(*)::int AS count FROM "Contact", unnest(tags) AS t GROUP BY t ORDER BY count DESC`,
    prisma.$queryRaw<{ source: string; count: number }[]>`SELECT coalesce(source,'') AS source, count(*)::int AS count FROM "Contact" GROUP BY source ORDER BY count DESC`,
  ]);
  res.json({ total, subscribed, unsubscribed, bounced, newThisMonth, tags: tagRows, sources: sourceRows });
});

const CONSENT_METHOD_HE: Record<string, string> = {
  checkbox: 'סימן/ה תיבת הסכמה בטופס', form: 'שלח/ה טופס הרשמה', manual: 'הוסף ידנית', import: 'ייבוא', resubscribe: 'חזר/ה לרשימה בעצמו/ה',
};
const fmtDateTime = (d: Date | null) => (d ? d.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' }) : '');

router.get('/contacts/export.csv', async (req, res) => {
  const contacts = await prisma.contact.findMany({ where: contactFilter(req.query), orderBy: { createdAt: 'desc' } });
  const statusHe: Record<string, string> = { SUBSCRIBED: 'רשום', UNSUBSCRIBED: 'הוסר', BOUNCED: 'כתובת שגויה', COMPLAINED: 'דיווח ספאם', NO_CONSENT: 'בלי הסכמה' };
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['שם', 'שם פרטי', 'מייל', 'טלפון', 'סטטוס', 'תגיות', 'מקור', 'תאריך הרשמה', 'הערות', 'מועד ההסכמה', 'אופן ההסכמה', 'נוסח ההסכמה', 'דף ההרשמה', 'כתובת IP', 'מועד הסרה'].map(q).join(','),
    ...contacts.map((c) => [
      c.name, c.firstName || (c.name || '').trim().split(/\s+/)[0], c.email, c.phone, statusHe[c.status], c.tags.join(' | '), c.source,
      c.createdAt.toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' }), c.notes,
      fmtDateTime(c.consentAt), CONSENT_METHOD_HE[c.consentMethod || ''] || c.consentMethod, c.consentText, c.consentPage, c.consentIp, fmtDateTime(c.unsubscribedAt),
    ].map(q).join(',')),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="contacts-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
});

router.get('/contacts/:id', async (req, res) => {
  const contact = await prisma.contact.findUnique({
    where: { id: req.params.id },
    include: {
      sends: {
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { campaign: { select: { id: true, name: true, kind: true } } },
      },
      visits: { orderBy: { createdAt: 'desc' }, take: 30 },
    },
  });
  if (!contact) return res.status(404).json({ error: 'איש הקשר לא נמצא' });
  const [{ crm }] = await withCrm([contact]);
  res.json({ ...contact, crm, visits: contact.visits.map((v) => ({ ...v, sourceLabel: sourceLabel(v.source, v.referrer) })) });
});

// A mailing contact who called, asked for a meeting or was met: opens a lead for them.
router.post('/contacts/:id/to-lead', async (req, res) => {
  const done = await contactToLead(req.params.id, req.body || {});
  if (!done) return res.status(404).json({ error: 'איש הקשר לא נמצא' });
  res.json({ leadId: done.lead.id, existed: done.existed });
});

router.post('/contacts', async (req, res) => {
  const email = normalizeEmail(req.body.email);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'כתובת המייל לא תקינה' });
  if (!req.body.consentConfirmed) return res.status(400).json({ error: 'יש לאשר שאיש הקשר הסכים לקבל דיוור' });
  try {
    const contact = await prisma.contact.create({
      data: {
        email,
        name: str(req.body.name, 80),
        firstName: str(req.body.firstName, 40),
        phone: str(req.body.phone, 30),
        notes: str(req.body.notes, 1000),
        tags: cleanTags(req.body.tags),
        source: 'ידני',
        consentAt: new Date(),
        consentText: 'אושר ידנית על ידי בעל המערכת',
        consentMethod: 'manual',
      },
    });
    res.status(201).json(contact);
  } catch (e: any) {
    if (e.code === 'P2002') return res.status(400).json({ error: 'איש קשר עם המייל הזה כבר קיים' });
    throw e;
  }
});

router.put('/contacts/:id', async (req, res) => {
  const data: Prisma.ContactUpdateInput = {};
  if (req.body.name !== undefined) data.name = str(req.body.name, 80);
  if (req.body.firstName !== undefined) data.firstName = str(req.body.firstName, 40);
  if (req.body.phone !== undefined) data.phone = str(req.body.phone, 30);
  if (req.body.notes !== undefined) data.notes = str(req.body.notes, 1000);
  if (req.body.tags !== undefined) data.tags = cleanTags(req.body.tags);
  if (req.body.email !== undefined) {
    const email = normalizeEmail(req.body.email);
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'כתובת המייל לא תקינה' });
    data.email = email;
  }
  if (req.body.status === 'UNSUBSCRIBED') Object.assign(data, { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() });
  if (req.body.status === 'SUBSCRIBED') {
    if (!req.body.consentConfirmed) return res.status(400).json({ error: 'יש לאשר שאיש הקשר ביקש לחזור לרשימה' });
    Object.assign(data, { status: 'SUBSCRIBED', unsubscribedAt: null, consentAt: new Date(), consentMethod: 'manual', consentText: 'הוחזר לרשימה ידנית לבקשת איש הקשר' });
  }
  try {
    res.json(await prisma.contact.update({ where: { id: req.params.id }, data }));
  } catch (e: any) {
    if (e.code === 'P2002') return res.status(400).json({ error: 'איש קשר עם המייל הזה כבר קיים' });
    throw e;
  }
});

router.post('/contacts/bulk', async (req, res) => {
  const ids: string[] = Array.isArray(req.body.ids) ? req.body.ids.map(String) : [];
  const tag = cleanTag(req.body.tag);
  if (!ids.length) return res.status(400).json({ error: 'לא נבחרו אנשי קשר' });
  switch (req.body.action) {
    case 'addTag':
      if (!tag) return res.status(400).json({ error: 'חסרה תגית' });
      await prisma.$executeRaw`UPDATE "Contact" SET tags = array_append(tags, ${tag}), "updatedAt" = now() WHERE id IN (${Prisma.join(ids)}) AND NOT (${tag} = ANY(tags))`;
      break;
    case 'removeTag':
      await prisma.$executeRaw`UPDATE "Contact" SET tags = array_remove(tags, ${tag}), "updatedAt" = now() WHERE id IN (${Prisma.join(ids)})`;
      break;
    case 'unsubscribe':
      await prisma.contact.updateMany({ where: { id: { in: ids } }, data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() } });
      break;
    case 'noConsent':
      await prisma.contact.updateMany({ where: { id: { in: ids } }, data: { status: 'NO_CONSENT', consentAt: null, consentMethod: null, consentText: 'לא ניתנה הסכמה לקבלת דיוור' } });
      break;
    case 'delete':
      await prisma.contact.deleteMany({ where: { id: { in: ids } } });
      break;
    default:
      return res.status(400).json({ error: 'פעולה לא מוכרת' });
  }
  res.json({ ok: true, count: ids.length });
});

router.post('/contacts/import', async (req, res) => {
  if (!req.body.consentConfirmed) return res.status(400).json({ error: 'יש לאשר שכל אנשי הקשר ברשימה הסכימו לקבל דיוור' });
  const rows: any[] = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 5000) : [];
  const tags = cleanTags(req.body.tags);
  const source = str(req.body.source, 60) || 'ייבוא';
  let created = 0, updated = 0, invalid = 0, skippedUnsubscribed = 0;
  for (const row of rows) {
    const email = normalizeEmail(row.email);
    if (!EMAIL_RE.test(email)) { invalid++; continue; }
    const name = str(row.name, 80);
    const firstName = str(row.firstName, 40);
    const phone = str(row.phone, 30);
    const existing = await prisma.contact.findUnique({ where: { email } });
    if (!existing) {
      await prisma.contact.create({
        data: {
          email, name, firstName, phone, tags, source,
          consentAt: row.date && !isNaN(Date.parse(row.date)) ? new Date(row.date) : new Date(),
          consentText: str(req.body.consentText, 300) || 'יובא ברשימה שאושרה כרשימת נרשמים',
          consentMethod: 'import',
        },
      });
      created++;
    } else {
      if (existing.status !== 'SUBSCRIBED') skippedUnsubscribed++;
      await prisma.contact.update({
        where: { email },
        data: {
          name: existing.name || name,
          firstName: existing.firstName || firstName,
          phone: existing.phone || phone,
          tags: [...new Set([...existing.tags, ...tags])],
        },
      });
      updated++;
    }
  }
  res.json({ created, updated, invalid, skippedUnsubscribed });
});

// ── Media library ───────────────────────────────────────────────────────────

const MEDIA_DIR = path.join(UPLOAD_DIR, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' };

const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: MEDIA_DIR,
    filename: (_req, file, cb) => cb(null, `${uuidv4()}${IMAGE_TYPES[file.mimetype] || '.bin'}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, !!IMAGE_TYPES[file.mimetype]),
});

const mediaUrl = async (filename: string) => `${await getBaseUrl()}/uploads/media/${filename}`;

router.get('/media', async (_req, res) => {
  const items = await prisma.media.findMany({ orderBy: { createdAt: 'desc' }, take: 120 });
  res.json(await Promise.all(items.map(async (m) => ({ ...m, url: await mediaUrl(m.filename) }))));
});

router.post('/media', mediaUpload.single('file'), async (req: AuthRequest, res) => {
  if (!req.file) return res.status(400).json({ error: 'אפשר להעלות רק תמונות (JPG, PNG, GIF, WEBP) עד 5MB' });
  await keepFile(`media/${req.file.filename}`, req.file.mimetype).catch((e) => console.error('[FILES] keep failed', e?.message || e));
  const width = parseInt(String(req.body.width || '')) || null;
  const height = parseInt(String(req.body.height || '')) || null;
  const media = await prisma.media.create({
    data: {
      filename: req.file.filename,
      name: str(req.body.name, 120) || req.file.originalname.slice(0, 120),
      mimeType: req.file.mimetype,
      size: req.file.size,
      width,
      height,
    },
  });
  res.status(201).json({ ...media, url: await mediaUrl(media.filename) });
});

router.delete('/media/:id', async (req, res) => {
  const media = await prisma.media.findUnique({ where: { id: req.params.id } });
  if (!media) return res.status(404).json({ error: 'לא נמצא' });
  await prisma.media.delete({ where: { id: media.id } });
  dropFile(`media/${path.basename(media.filename)}`).catch(() => {});
  res.json({ ok: true });
});

// ── Videos in emails ────────────────────────────────────────────────────────

const VIDEO_DIR = path.join(UPLOAD_DIR, 'video');
fs.mkdirSync(VIDEO_DIR, { recursive: true });
const VIDEO_TYPES = ['video/mp4', 'video/x-m4v', 'video/quicktime'];
const videoUpload = multer({
  // iPhone .mov files are served as .mp4 too: the same kind of file inside, and browsers play it instead of downloading it.
  storage: multer.diskStorage({ destination: VIDEO_DIR, filename: (_req, _file, cb) => cb(null, `${uuidv4()}.mp4`) }),
  limits: { fileSize: 150 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, VIDEO_TYPES.includes(file.mimetype)),
});

router.post('/video', videoUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'אפשר להעלות רק סרטון MP4 או MOV, עד 150MB' });
  await keepFile(`video/${req.file.filename}`, 'video/mp4').catch((e) => console.error('[FILES] keep failed', e?.message || e));
  res.status(201).json({ url: `${await getBaseUrl()}/uploads/video/${req.file.filename}`, size: req.file.size });
});

// The cover picture of a YouTube video, passed through us so the browser may draw the play button on it.
router.get('/video-cover/:id', async (req, res) => {
  if (!/^[\w-]{11}$/.test(req.params.id)) return res.status(400).json({ error: 'קישור לא תקין' });
  for (const size of ['maxresdefault', 'hqdefault']) {
    const r = await fetch(`https://i.ytimg.com/vi/${req.params.id}/${size}.jpg`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (r?.ok) return res.type('image/jpeg').send(Buffer.from(await r.arrayBuffer()));
  }
  res.status(404).json({ error: 'לא נמצאה תמונה לסרטון' });
});

// ── Guide file (the PDF the emails link to) ─────────────────────────────────

const GUIDE_DIR = path.join(UPLOAD_DIR, 'guide');
fs.mkdirSync(GUIDE_DIR, { recursive: true });
const guideUpload = multer({
  storage: multer.diskStorage({ destination: GUIDE_DIR, filename: (_req, _file, cb) => cb(null, `guide-${uuidv4().slice(0, 8)}.pdf`) }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype === 'application/pdf'),
});

const removeHostedGuide = (url: string) => {
  try {
    const p = new URL(url).pathname;
    if (p.startsWith('/uploads/guide/')) dropFile(relOf(p)).catch(() => {});
  } catch { /* not ours */ }
};

router.post('/guide', guideUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'אפשר להעלות רק קובץ PDF, עד 25MB' });
  await keepFile(`guide/${req.file.filename}`, 'application/pdf').catch((e) => console.error('[FILES] keep failed', e?.message || e));
  const previous = (await getMarketingSettings()).guideUrl;
  // multer reads the multipart filename as latin1; Hebrew names need re-decoding.
  const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').replace(/\.pdf$/i, '');
  const settings = await saveMarketingSettings({ guideUrl: `${await getBaseUrl()}/uploads/guide/${req.file.filename}`, guideName: name });
  if (previous) removeHostedGuide(previous);
  res.status(201).json({ settings });
});

router.delete('/guide', async (_req, res) => {
  const previous = (await getMarketingSettings()).guideUrl;
  const settings = await saveMarketingSettings({ guideUrl: '', guideName: '' });
  if (previous) removeHostedGuide(previous);
  res.json({ settings });
});

// ── Settings / status ───────────────────────────────────────────────────────

router.get('/settings', async (_req, res) => {
  const [settings, domain, sent24h] = await Promise.all([getMarketingSettings(), sendingDomainStatus(), sentInLast24h()]);
  res.json({ settings, domain, quota: { dailyLimit: DAILY_LIMIT, sentLast24h: sent24h } });
});

router.put('/settings', async (req, res) => {
  res.json({ settings: await saveMarketingSettings(req.body || {}) });
});

// ── Templates ───────────────────────────────────────────────────────────────

router.get('/templates', async (_req, res) => {
  const saved = await prisma.emailTemplate.findMany({ orderBy: { updatedAt: 'desc' } });
  const starters = Object.entries(STARTERS).map(([key, s]) => ({ key, label: s.label }));
  res.json({ starters, saved });
});

router.post('/templates', async (req, res) => {
  const name = str(req.body.name, 80);
  if (!name || !req.body.design) return res.status(400).json({ error: 'חסר שם לתבנית' });
  res.status(201).json(await prisma.emailTemplate.create({ data: { name, design: req.body.design } }));
});

router.delete('/templates/:id', async (req, res) => {
  await prisma.emailTemplate.deleteMany({ where: { id: req.params.id } });
  res.json({ ok: true });
});

// ── Campaigns ───────────────────────────────────────────────────────────────

router.get('/campaigns', async (_req, res) => {
  const campaigns = await prisma.campaign.findMany({
    where: { kind: 'BROADCAST' },
    orderBy: { updatedAt: 'desc' },
    select: { id: true, name: true, subject: true, status: true, scheduledAt: true, sentAt: true, startedAt: true, audienceTags: true, createdAt: true, updatedAt: true },
  });
  const stats = await statsByCampaign(campaigns.map((c) => c.id));
  res.json(campaigns.map((c) => ({ ...c, stats: stats.get(c.id) || emptyStats })));
});

router.get('/welcome', async (_req, res) => {
  const welcome = await getWelcomeCampaign();
  const stats = await statsByCampaign([welcome.id]);
  res.json({ ...welcome, stats: stats.get(welcome.id) || emptyStats });
});

router.post('/welcome/status', async (req, res) => {
  const welcome = await getWelcomeCampaign();
  const active = !!req.body.active;
  if (active && !welcome.subject.trim()) return res.status(400).json({ error: 'חסר נושא למייל' });
  res.json(await prisma.campaign.update({ where: { id: welcome.id }, data: { status: active ? 'ACTIVE' : 'PAUSED' } }));
});

router.post('/campaigns', async (req, res) => {
  const s = await getMarketingSettings();
  const starterOptions = { brand: s.brand, logoUrl: s.logoUrl, senderName: s.senderName, businessName: s.businessName };
  let design: any;
  let base: Partial<{ subject: string; preheader: string | null; audienceTags: string[]; markAsAd: boolean; fromName: string | null }> = {};
  let name = str(req.body.name, 120) || 'קמפיין חדש';

  if (req.body.duplicateOf) {
    const src = await prisma.campaign.findUnique({ where: { id: String(req.body.duplicateOf) } });
    if (!src) return res.status(404).json({ error: 'הקמפיין המקורי לא נמצא' });
    design = src.design;
    base = { subject: src.subject, preheader: src.preheader, audienceTags: src.audienceTags, markAsAd: src.markAsAd, fromName: src.fromName };
    name = `${src.name} (עותק)`;
  } else if (req.body.templateId) {
    const t = await prisma.emailTemplate.findUnique({ where: { id: String(req.body.templateId) } });
    if (!t) return res.status(404).json({ error: 'התבנית לא נמצאה' });
    design = t.design;
  } else {
    const key = (req.body.starter in STARTERS ? req.body.starter : 'newsletter') as StarterKey;
    design = STARTERS[key].build(starterOptions);
  }
  const campaign = await prisma.campaign.create({ data: { name, design, ...base } });
  res.status(201).json(campaign);
});

router.get('/campaigns/:id', async (req, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign) return res.status(404).json({ error: 'הקמפיין לא נמצא' });
  res.json(campaign);
});

const EDITABLE = ['DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED'];

router.put('/campaigns/:id', async (req, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign) return res.status(404).json({ error: 'הקמפיין לא נמצא' });
  const b = req.body || {};
  const data: Prisma.CampaignUpdateInput = {};
  if (b.name !== undefined) data.name = str(b.name, 120) || campaign.name;
  if (EDITABLE.includes(campaign.status)) {
    if (b.subject !== undefined) data.subject = String(b.subject).slice(0, 200);
    if (b.preheader !== undefined) data.preheader = str(b.preheader, 200);
    if (b.fromName !== undefined) data.fromName = str(b.fromName, 60);
    if (b.markAsAd !== undefined) data.markAsAd = !!b.markAsAd;
    if (b.audienceTags !== undefined) data.audienceTags = cleanTags(b.audienceTags);
    if (b.design !== undefined && b.design && Array.isArray(b.design.blocks)) data.design = b.design;
  } else if (Object.keys(b).some((k) => k !== 'name')) {
    return res.status(400).json({ error: 'אי אפשר לערוך קמפיין שכבר נשלח. אפשר לשכפל אותו.' });
  }
  res.json(await prisma.campaign.update({ where: { id: campaign.id }, data }));
});

router.delete('/campaigns/:id', async (req, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign) return res.json({ ok: true });
  if (campaign.kind === 'WELCOME') return res.status(400).json({ error: 'את מייל הברוכים הבאים אפשר רק לכבות' });
  if (campaign.status === 'SENDING') return res.status(400).json({ error: 'הקמפיין נמצא בשליחה. קודם עוצרים אותו.' });
  await prisma.campaign.delete({ where: { id: campaign.id } });
  res.json({ ok: true });
});

// Account names default to a placeholder like "המאמן שלי"; previews should greet the real person.
const ownerName = (name: string | null | undefined, s: { senderName: string }) =>
  name && !/^המאמן/.test(name.trim()) ? name : s.senderName || 'ישראל ישראלי';

router.post('/campaigns/:id/preview', async (req: AuthRequest, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign) return res.status(404).json({ error: 'הקמפיין לא נמצא' });
  const settings = await getMarketingSettings();
  const merged = {
    ...campaign,
    design: req.body.design ?? campaign.design,
    subject: req.body.subject ?? campaign.subject,
    preheader: req.body.preheader ?? campaign.preheader,
    markAsAd: req.body.markAsAd ?? campaign.markAsAd,
  };
  const coach = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { name: true, email: true } });
  const sample = { name: str(req.body.sampleName, 80) ?? ownerName(coach?.name, settings), email: coach?.email ?? '', unsubToken: 'preview' };
  const built = buildForSend(merged, sample, null, await getBaseUrl(), settings);
  res.json({ subject: built.subject, html: built.html, text: built.text, fromName: merged.fromName || settings.senderName });
});

router.post('/campaigns/:id/test', async (req: AuthRequest, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign) return res.status(404).json({ error: 'הקמפיין לא נמצא' });
  const emails = cleanTags(req.body.emails).map(normalizeEmail).filter((e) => EMAIL_RE.test(e)).slice(0, 5);
  if (!emails.length) return res.status(400).json({ error: 'יש לכתוב לפחות כתובת מייל אחת' });
  if (!campaign.subject.trim()) return res.status(400).json({ error: 'חסר נושא למייל' });
  const settings = await getMarketingSettings();
  const coach = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { name: true } });
  const base = await getBaseUrl();
  const attachments = await campaignAttachments(campaign, settings);
  const results: { email: string; ok: boolean; error?: string }[] = [];
  for (const email of emails) {
    const built = buildForSend(campaign, { name: ownerName(coach?.name, settings), email, unsubToken: 'preview' }, null, base, settings);
    try {
      await sendEmail(email, `[בדיקה] ${built.subject}`, built.html, attachments, {
        logAs: 'מייל בדיקה',
        fromName: campaign.fromName || settings.senderName,
        replyTo: settings.replyTo || undefined,
        text: built.text,
      });
      results.push({ email, ok: true });
    } catch (err: any) {
      const noDomain = err instanceof EmailError && (err.status === 403 || err.status === 422) && fromEmailAddress().endsWith('@resend.dev');
      results.push({
        email,
        ok: false,
        error: noDomain
          ? 'עד שהדומיין יחובר, אפשר לשלוח בדיקה רק לכתובת המייל שלך'
          : 'השליחה נכשלה, נסו שוב בעוד דקה',
      });
    }
  }
  res.json({ results });
});

router.get('/campaigns/:id/audience', async (req, res) => {
  const tags = cleanTags(req.query.tags);
  res.json({ count: await prisma.contact.count({ where: audienceWhere(tags) }) });
});

router.post('/campaigns/:id/send', async (req, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign || campaign.kind !== 'BROADCAST') return res.status(404).json({ error: 'הקמפיין לא נמצא' });
  if (campaign.status !== 'DRAFT') return res.status(400).json({ error: 'הקמפיין כבר נשלח או תוזמן' });
  if (!campaign.subject.trim()) return res.status(400).json({ error: 'חסר נושא למייל' });
  const domain = await sendingDomainStatus();
  if (!domain.ready) return res.status(400).json({ error: 'כדי לשלוח לנרשמים צריך קודם לחבר דומיין שליחה (בהגדרות הדיוור)' });
  const mktSettings = await getMarketingSettings();
  if (!mktSettings.address.trim()) {
    return res.status(400).json({ error: 'החוק מחייב כתובת עסק בתחתית המייל. הוסיפו אותה בהגדרות הדיוור.' });
  }
  let scheduledAt: Date | null = null;
  if (req.body.scheduledAt) {
    scheduledAt = new Date(req.body.scheduledAt);
    if (isNaN(scheduledAt.getTime()) || scheduledAt.getTime() < Date.now() + 60_000) {
      return res.status(400).json({ error: 'מועד התזמון צריך להיות בעתיד' });
    }
  }
  try {
    const count = await startCampaign(campaign.id, scheduledAt, req.body.skipAlreadyGot !== false);
    res.json({ ok: true, count, scheduledAt });
  } catch (e: any) {
    res.status(400).json({ error: e.message || 'השליחה נכשלה' });
  }
});

// Before sending: did an email with the same subject already go (or is about to go) to these people?
router.get('/campaigns/:id/duplicates', async (req, res) => {
  const { matches, alreadyGot } = await sameSubjectCampaigns(req.params.id);
  res.json({ matches, alreadyGot: alreadyGot.size });
});

router.post('/campaigns/:id/cancel', async (req, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign) return res.status(404).json({ error: 'הקמפיין לא נמצא' });
  if (campaign.status === 'SCHEDULED') {
    await prisma.campaignSend.deleteMany({ where: { campaignId: campaign.id, status: 'QUEUED' } });
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'DRAFT', scheduledAt: null } });
  } else if (campaign.status === 'SENDING') {
    await prisma.campaignSend.updateMany({ where: { campaignId: campaign.id, status: 'QUEUED' }, data: { status: 'SKIPPED', error: STOPPED } });
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'SENT', sentAt: new Date() } });
  } else {
    return res.status(400).json({ error: 'אין מה לעצור' });
  }
  res.json({ ok: true });
});

// Continues a stopped campaign, only to those who did not get it yet.
router.post('/campaigns/:id/resume', async (req, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign) return res.status(404).json({ error: 'הקמפיין לא נמצא' });
  if (campaign.kind !== 'BROADCAST' || campaign.status !== 'SENT') return res.status(400).json({ error: 'אין שליחה עצורה להמשיך' });
  res.json(await resumeCampaign(campaign.id));
});

router.get('/campaigns/:id/report', async (req, res) => {
  const campaign = await prisma.campaign.findUnique({ where: { id: req.params.id } });
  if (!campaign) return res.status(404).json({ error: 'הקמפיין לא נמצא' });
  const [stats, sends, links] = await Promise.all([
    statsByCampaign([campaign.id]),
    prisma.campaignSend.findMany({
      where: { campaignId: campaign.id },
      orderBy: [{ clickedAt: { sort: 'desc', nulls: 'last' } }, { openedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'asc' }],
      take: 2000,
      include: { contact: { select: { id: true, name: true, email: true, status: true } } },
    }),
    // One row per link and place in the email (top / mid / bottom button of the same link).
    prisma.$queryRaw<{ url: string; pos: string | null; clicks: number; people: number }[]>`
      SELECT e.url, e.pos, count(*)::int AS clicks, count(DISTINCT e."sendId")::int AS people
      FROM "CampaignEvent" e JOIN "CampaignSend" s ON s.id = e."sendId"
      WHERE s."campaignId" = ${campaign.id} AND e.type IN ('click', 'download') AND e.url IS NOT NULL
      GROUP BY e.url, e.pos
      ORDER BY sum(count(*)) OVER (PARTITION BY e.url) DESC, e.url,
        CASE e.pos WHEN 'top' THEN 0 WHEN 'mid' THEN 1 WHEN 'bottom' THEN 2 ELSE 3 END
      LIMIT 50`,
  ]);
  const [sent24h, domain] = await Promise.all([sentInLast24h(), sendingDomainStatus()]);
  // Who opened the video: each person once, and how many times in all.
  const isVideo = videoLinkTest(campaign.design);
  const watched = new Map<string, { at: Date; times: number }>();
  if (isVideo) {
    const clicks = await prisma.campaignEvent.findMany({
      where: { type: 'click', send: { campaignId: campaign.id } }, select: { sendId: true, url: true, createdAt: true }, orderBy: { createdAt: 'asc' },
    });
    for (const c of clicks) {
      if (!isVideo(c.url)) continue;
      const w = watched.get(c.sendId);
      if (w) w.times++;
      else watched.set(c.sendId, { at: c.createdAt, times: 1 });
    }
  }
  res.json({
    campaign,
    stats: stats.get(campaign.id) || emptyStats,
    video: isVideo ? { people: watched.size, times: [...watched.values()].reduce((n, w) => n + w.times, 0) } : null,
    links: links.map((l: (typeof links)[number]) => ({ ...l, video: !!isVideo?.(l.url) })),
    recipients: sends.map((s) => ({
      id: s.id, status: s.status, email: s.email, name: s.contact.name, contactId: s.contact.id, contactStatus: s.contact.status,
      sentAt: s.sentAt, openedAt: s.openedAt, clickedAt: s.clickedAt, downloadedAt: s.downloadedAt, unsubscribedAt: s.unsubscribedAt, opens: s.opens, clicks: s.clicks, error: s.error,
      videoAt: watched.get(s.id)?.at ?? null, videoTimes: watched.get(s.id)?.times ?? 0,
    })),
    queue: { dailyLimit: DAILY_LIMIT, sentLast24h: sent24h, domainReady: domain.ready },
  });
});

// ── Tracking: landing visits → sign-ups → guide email → opens → downloads ───

const SOURCE_NAMES: Record<string, string> = {
  share: 'שיתוף מהדף', status: 'סטטוס וואטסאפ', 'mail-top': 'מייל, כפתור עליון', 'mail-mid': 'מייל, כפתור באמצע', 'mail-bottom': 'מייל, כפתור תחתון', whatsapp: 'וואטסאפ', wa: 'וואטסאפ', email: 'מייל', mail: 'מייל', newsletter: 'מייל',
  facebook: 'פייסבוק', fb: 'פייסבוק', instagram: 'אינסטגרם', ig: 'אינסטגרם', sms: 'SMS', qr: 'קוד QR', video: 'סרטון', direct: 'כניסה ישירה',
};
export function sourceLabel(source: string | null, referrer: string | null) {
  const s = (source || '').trim();
  if (s) return SOURCE_NAMES[s.toLowerCase()] || s;
  const r = (referrer || '').toLowerCase();
  if (!r) return 'כניסה ישירה';
  if (r.includes('whatsapp')) return 'וואטסאפ';
  if (r.includes('facebook') || r === 'fb.com') return 'פייסבוק';
  if (r.includes('instagram')) return 'אינסטגרם';
  if (/(^|\.)mail\.|outlook|walla/.test(r)) return 'מייל';
  if (r.includes('google.')) return 'גוגל';
  return r.replace(/^www\./, '');
}

// ---- Promotions: each one gets its own link (?src=<code>); its visits, sign-ups and downloads are counted ----

const israelDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const PROMO_CODE = /^[a-z0-9][a-z0-9-]{1,29}$/;
const RESERVED_CODES = new Set(Object.keys(SOURCE_NAMES).concat(['email', 'direct']));

function promoLink(url: string, code: string) {
  return url + (url.includes('?') ? '&' : '?') + 'src=' + encodeURIComponent(code);
}

async function defaultLandingUrl() {
  const rows = await prisma.$queryRaw<{ host: string }[]>`
    SELECT split_part(page, '/', 1) AS host FROM "PageVisit"
    WHERE "createdAt" > now() - interval '90 days' AND page NOT LIKE 'localhost%'
      AND page NOT LIKE '%/thank-you%' AND page NOT LIKE '%/pgisha%' AND page NOT LIKE '%/book%'
    GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`;
  return rows[0]?.host ? `https://${rows[0].host}/` : 'https://yehoshua.co.il/';
}

async function newPromoCode(name: string) {
  const latin = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20);
  for (let i = 0; i < 20; i++) {
    const rand = Math.random().toString(36).slice(2, 5);
    const code = latin.length >= 2 && i === 0 && !RESERVED_CODES.has(latin) ? latin : `${latin.length >= 2 ? latin : 'ad'}-${rand}`;
    if (!(await prisma.promotion.findUnique({ where: { code } }))) return code;
  }
  return `ad-${Date.now().toString(36)}`;
}

function parseDay(v: unknown) {
  const d = String(v || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`) : null;
}

// Visitors who came through each code, and the people who signed up after arriving through it
// (or whose sign-up itself carried the code), and how many of them downloaded the guide.
// Someone else's email that carries the guide-by-email link: how many opened it (estimated readers, and all
// opens). The rest of the way (visits, sign-ups, downloads) is counted by promoStats. "" is the general link.
export async function mailStats(codes: string[]) {
  const out = new Map<string, { mailReaders: number; mailOpens: number }>();
  for (const c of codes) out.set(c, { mailReaders: 0, mailOpens: 0 });
  if (!codes.length) return out;
  const opens = await prisma.mailOpen.groupBy({ by: ['code'], where: { code: { in: codes } }, _count: { _all: true }, _sum: { opens: true } });
  for (const o of opens) Object.assign(out.get(o.code)!, { mailReaders: o._count._all, mailOpens: o._sum.opens || 0 });
  return out;
}

export async function promoStats(codes: string[]) {
  const out = new Map<string, { visitors: number; signups: number; downloads: number }>();
  if (!codes.length) return out;
  const [visits, people] = await Promise.all([
    prisma.$queryRaw<{ code: string; visitors: number }[]>`
      SELECT lower(source) AS code, count(DISTINCT "visitorId")::int AS visitors FROM "PageVisit"
      WHERE lower(source) = ANY(${codes}) AND page NOT LIKE '%/thank-you%' AND page NOT LIKE '%/pgisha%' AND page NOT LIKE '%/book%'
      GROUP BY 1`,
    prisma.$queryRaw<{ code: string; signups: number; downloads: number }[]>`
      WITH a AS (
        SELECT lower(c.source) AS code, c.id FROM "Contact" c WHERE lower(c.source) = ANY(${codes})
        UNION
        SELECT lower(v.source), c.id FROM "PageVisit" v JOIN "Contact" c ON c.id = v."contactId"
        WHERE lower(v.source) = ANY(${codes}) AND v."createdAt" <= c."createdAt" + interval '2 minutes'
      )
      SELECT a.code, count(DISTINCT a.id)::int AS signups,
        count(DISTINCT a.id) FILTER (WHERE EXISTS (SELECT 1 FROM "CampaignSend" s WHERE s."contactId" = a.id AND s."downloadedAt" IS NOT NULL))::int AS downloads
      FROM a GROUP BY a.code`,
  ]);
  for (const c of codes) out.set(c, { visitors: 0, signups: 0, downloads: 0 });
  for (const v of visits) out.get(v.code)!.visitors = v.visitors;
  for (const p of people) Object.assign(out.get(p.code)!, { signups: p.signups, downloads: p.downloads });
  return out;
}

// Day by day (Israel days) for one code: unique visitors and the people who signed up through it.
export async function promoDaily(code: string) {
  const [visits, signups] = await Promise.all([
    prisma.$queryRaw<{ day: string; n: number }[]>`
      SELECT to_char("createdAt" AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD') AS day, count(DISTINCT "visitorId")::int AS n FROM "PageVisit"
      WHERE lower(source) = ${code} AND page NOT LIKE '%/thank-you%' AND page NOT LIKE '%/pgisha%' AND page NOT LIKE '%/book%'
      GROUP BY 1`,
    prisma.$queryRaw<{ day: string; n: number }[]>`
      WITH a AS (
        SELECT c.id, c."createdAt" FROM "Contact" c WHERE lower(c.source) = ${code}
        UNION
        SELECT c.id, c."createdAt" FROM "PageVisit" v JOIN "Contact" c ON c.id = v."contactId"
        WHERE lower(v.source) = ${code} AND v."createdAt" <= c."createdAt" + interval '2 minutes'
      )
      SELECT to_char("createdAt" AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD') AS day, count(DISTINCT id)::int AS n FROM a GROUP BY 1`,
  ]);
  const days = new Map<string, { day: string; visitors: number; signups: number }>();
  const at = (day: string) => days.get(day) || days.set(day, { day, visitors: 0, signups: 0 }).get(day)!;
  for (const v of visits) at(v.day).visitors = v.n;
  for (const v of signups) at(v.day).signups = v.n;
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Cost per result, rounded to whole shekels (null when there is no cost or no result yet). */
const per = (cost: number | null, n: number) => (cost && n > 0 ? Math.round((cost / n) * 10) / 10 : null);

/** What the advertiser sees: numbers only, nobody's name or address. */
export async function promoReport(token: string) {
  const p = await prisma.promotion.findFirst({ where: { reportToken: token } });
  if (!p) return null;
  const [stats, mail, daily] = await Promise.all([promoStats([p.code]), mailStats([p.code]), promoDaily(p.code)]);
  const s = { ...stats.get(p.code)!, ...mail.get(p.code)! };
  return {
    name: p.name,
    day: israelDay(p.date),
    visitors: s.visitors,
    signups: s.signups,
    downloads: s.downloads,
    mailReaders: s.mailReaders,
    cost: p.cost,
    cpl: per(p.cost, s.signups),
    costPerDownload: per(p.cost, s.downloads),
    costPerClick: per(p.cost, s.visitors),
    daily,
    at: new Date().toISOString(),
  };
}

router.get('/promotions', async (_req, res) => {
  const [rows, defaultUrl] = await Promise.all([prisma.promotion.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }), defaultLandingUrl()]);
  const [stats, mail] = await Promise.all([promoStats(rows.map((r) => r.code)), mailStats(rows.map((r) => r.code))]);
  res.json({
    defaultUrl,
    promotions: rows.map((r) => ({ ...r, day: israelDay(r.date), link: promoLink(r.url, r.code), ...stats.get(r.code)!, ...mail.get(r.code)!, cpl: per(r.cost, stats.get(r.code)!.signups) })),
  });
});

router.post('/promotions', async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80);
  const date = parseDay(req.body.date);
  if (!name) return res.status(400).json({ error: 'צריך לתת לפרסום שם' });
  if (!date) return res.status(400).json({ error: 'צריך לבחור תאריך' });
  let url = String(req.body.url || '').trim() || await defaultLandingUrl();
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; url = u.toString(); } catch { return res.status(400).json({ error: 'הכתובת של הדף לא תקינה' }); }
  let code = String(req.body.code || '').trim().toLowerCase();
  if (code) {
    if (!PROMO_CODE.test(code)) return res.status(400).json({ error: 'הקוד יכול להכיל רק אותיות באנגלית, מספרים ומקף' });
    if (RESERVED_CODES.has(code)) return res.status(400).json({ error: 'הקוד הזה כבר בשימוש של המערכת, בחר אחר' });
    if (await prisma.promotion.findUnique({ where: { code } })) return res.status(400).json({ error: 'כבר יש פרסום עם הקוד הזה' });
  } else code = await newPromoCode(name);
  const row = await prisma.promotion.create({ data: { name, code, url, date, note: String(req.body.note || '').trim().slice(0, 300) || null, cost: (() => { const n = parseFloat(String(req.body.cost || '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; })() } });
  res.json({ ...row, day: israelDay(row.date), link: promoLink(row.url, row.code) });
});

// The code stays as it was: the link is already out in the world.
router.put('/promotions/:id', async (req, res) => {
  const data: { name?: string; date?: Date; note?: string | null; cost?: number | null } = {};
  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: 'צריך לתת לפרסום שם' });
    data.name = name;
  }
  if (req.body.date !== undefined) {
    const date = parseDay(req.body.date);
    if (!date) return res.status(400).json({ error: 'צריך לבחור תאריך' });
    data.date = date;
  }
  if (req.body.note !== undefined) data.note = String(req.body.note || '').trim().slice(0, 300) || null;
  if (req.body.cost !== undefined) {
    const n = parseFloat(String(req.body.cost).replace(/[^\d.]/g, ''));
    data.cost = Number.isFinite(n) && n > 0 ? n : null;
  }
  const row = await prisma.promotion.update({ where: { id: req.params.id }, data });
  res.json(row);
});

// The advertiser's report: a link that shows this promotion's numbers, without logging in. Made once, kept until revoked.
router.post('/promotions/:id/report', async (req, res) => {
  const p = await prisma.promotion.findUnique({ where: { id: req.params.id } });
  if (!p) return res.status(404).json({ error: 'הפרסום לא נמצא' });
  const row = p.reportToken ? p : await prisma.promotion.update({ where: { id: p.id }, data: { reportToken: crypto.randomBytes(12).toString('base64url') } });
  res.json({ reportToken: row.reportToken });
});

router.delete('/promotions/:id/report', async (req, res) => {
  await prisma.promotion.update({ where: { id: req.params.id }, data: { reportToken: null } });
  res.json({ ok: true });
});

router.delete('/promotions/:id', async (req, res) => {
  await prisma.promotion.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
});

// ---- Guide by email: a mailto button for people without a browser; requests are handled from Gmail ----

// The invisible image that counts opens of the email the link is pasted into (see /api/t/m).
const openPixel = (base: string, code: string | null) =>
  `<img src="${base}/api/t/m/${code ? `p-${code}` : 'g'}.gif" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;">`;

// html and linkHtml carry the counting image, for pasting and forwarding; linkView and preview do not,
// so the owner's own screen never counts as an open.
const snippet = (to: string, code: string | null, base: string) => ({
  mailto: guideMailto(to, code), html: guideMailButtonHtml(to, code) + openPixel(base, code), text: guideMailText(to, code), preview: guideMailButtonPreview(to, code),
  short: shortGuideMailto(to, code),
  linkHtml: shortLinkHtml(to, code) + openPixel(base, code), linkView: shortLinkHtml(to, code), linkText: shortLinkText(to, code),
  shortText: `למי שאין דפדפן: לקבלת המדריך במייל לחצו כאן (ייפתח מייל מוכן, רק לשלוח):\n${shortGuideMailto(to, code)}\n\nאו שלחו מייל אל ${to} עם הנושא: ${GUIDE_MAIL_SHORT}${code ? `-${code}` : ''}\nהמדריך יגיע אליכם בתשובה. בשליחת המייל אתם מאשרים לקבל את המדריך ועדכונים במייל. אפשר להסיר בכל עת.`,
});

router.get('/guide-mail', async (_req, res) => {
  const [status, recent, counts, schedule, suggestions, noConsent, waitingConsent] = await Promise.all([
    guideMailStatus(),
    prisma.mailRequest.findMany({ where: { status: { notIn: ['skip', 'suggested'] } }, orderBy: { createdAt: 'desc' }, take: 40 }),
    prisma.mailRequest.groupBy({ by: ['status'], _count: true }),
    guideMailSchedule(),
    prisma.mailRequest.findMany({ where: { status: 'suggested' }, orderBy: { receivedAt: 'desc' }, take: 20 }),
    noConsentCounts(),
    noConsentPeople(),
  ]);
  const promoNames = new Map((await prisma.promotion.findMany({ select: { code: true, name: true } })).map((p) => [p.code, p.name]));
  res.json({
    ...status,
    schedule: { mode: schedule.mode, label: schedule.label },
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    recent: recent.map((r) => ({ ...r, promotion: r.code ? promoNames.get(r.code) || r.code : null })),
    suggestions,
    noConsent,
    waitingConsent,
    snippet: status.address ? snippet(status.address, null, await getBaseUrl()) : null,
    mailStats: (await mailStats([''])).get('')!,
  });
});

router.get('/guide-mail/snippet', async (req, res) => {
  const { address } = await guideMailStatus();
  if (!address) return res.status(400).json({ error: 'אין כתובת למענה בהגדרות הדיוור' });
  const code = String(req.query.code || '').toLowerCase();
  if (code && !(await prisma.promotion.findUnique({ where: { code } }))) return res.status(404).json({ error: 'הפרסום לא נמצא' });
  res.json(snippet(address, code || null, await getBaseUrl()));
});

// The button and the link by email to the owner, to forward as is: no copying, nothing lost on the way.
router.post('/guide-mail/snippet/email', async (req: AuthRequest, res) => {
  const { address } = await guideMailStatus();
  if (!address) return res.status(400).json({ error: 'אין כתובת למענה בהגדרות הדיוור' });
  const code = String(req.body?.code || '').toLowerCase();
  const promo = code ? await prisma.promotion.findUnique({ where: { code } }) : null;
  if (code && !promo) return res.status(404).json({ error: 'הפרסום לא נמצא' });
  const { email: to } = await getAlertSettings();
  if (!to) return res.status(400).json({ error: 'אין כתובת מייל להתראות בהגדרות' });
  const s = snippet(address, code || null, await getBaseUrl());
  const font = 'font-family:Arial,Helvetica,sans-serif;';
  const html = `<!doctype html><html lang="he" dir="rtl"><body style="margin:0;padding:20px;background:#ffffff;${font}">` +
    `<p dir="rtl" style="margin:0 0 18px;${font}font-size:13px;color:#94a3b8;">להעביר הלאה (Forward). מה שמתחת לקו הוא מה שהקוראים יראו.${promo ? ` פרסום: ${promo.name.replace(/[<>&"]/g, '')}` : ''}</p>` +
    `<hr style="border:0;border-top:1px solid #e2e8f0;margin:0 0 20px;">` +
    `<div dir="rtl">${s.linkHtml}</div>` +
    `</body></html>`;
  try {
    await sendEmail(to, `הכפתור "קבל את המדריך במייל"${promo ? ` – ${promo.name}` : ''} (להעברה הלאה)`, html, [], { text: s.linkText, logAs: 'התראה אליך' });
  } catch (e: any) {
    return res.status(502).json({ error: `המייל לא נשלח: ${e?.message || e}` });
  }
  res.json({ ok: true, to });
});

// Connect the Gmail the requests arrive in.
// Returns through the calendar's callback, which is already registered with Google.
router.get('/guide-mail/connect', async (req, res) => {
  const redirectUri = `${req.protocol}://${req.get('host')}/api/calendar/callback`;
  try {
    res.json({ link: gmailConnectUrl(redirectUri), redirectUri });
  } catch (err: any) {
    res.status(400).json({ error: String(err?.message || err), redirectUri });
  }
});

router.post('/guide-mail/requests/:id/approve', async (req, res) => {
  try {
    res.json(await approveSuggestion(req.params.id));
  } catch (err: any) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

router.post('/guide-mail/requests/:id/dismiss', async (req, res) => {
  await dismissSuggestion(req.params.id);
  res.json({ ok: true });
});

router.post('/guide-mail/ask-consent/:contactId', async (req, res) => {
  try {
    res.json(await askConsentFromOne(req.params.contactId));
  } catch (err: any) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

router.post('/guide-mail/ask-consent', async (_req, res) => {
  try {
    res.json(await askConsentFromRequesters());
  } catch (err: any) {
    res.status(400).json({ error: String(err?.message || err) });
  }
});

router.post('/guide-mail/run', async (_req, res) => {
  res.json(await processGuideMailRequests());
});

// The secret link of the home-screen widget page (and a way to replace it).
router.get('/live/widget', async (req, res) => {
  const base = `${req.protocol}://${req.get('host')}`;
  const t = await widgetToken();
  res.json({ url: `${base}/api/public/widget/${t}`, json: `${base}/api/public/widget/${t}?format=json` });
});
router.post('/live/widget/renew', async (req, res) => {
  const base = `${req.protocol}://${req.get('host')}`;
  const t = await widgetToken(true);
  res.json({ url: `${base}/api/public/widget/${t}`, json: `${base}/api/public/widget/${t}?format=json` });
});

// ---- Live: a small screen for the phone's home screen — today's numbers and who just joined ----
router.get('/live', async (_req, res) => {
  const now = new Date();
  const today = israelDay(now);
  const since = new Date(now.getTime() - 36 * 3600_000);
  const realPages = {
    AND: [
      ...(process.env.NODE_ENV === 'production' ? [{ NOT: { page: { startsWith: 'localhost' } } }] : []),
      { NOT: { OR: ['/thank-you', '/pgisha', '/book'].map((p) => ({ page: { contains: p } })) } },
    ],
  };
  const [visits, joined, downloads, promos, waiting, subscribers] = await Promise.all([
    prisma.pageVisit.findMany({ where: { createdAt: { gte: since }, ...realPages }, select: { visitorId: true, createdAt: true } }),
    prisma.contact.findMany({
      where: guideRequestsSince(since),
      take: 2000,
      select: { id: true, name: true, email: true, source: true, status: true, consentMethod: true, createdAt: true, guideRequestedAt: true },
    }).then((rows) => rows.sort((a, b) => requestedAt(b).getTime() - requestedAt(a).getTime())),
    prisma.$queryRaw<{ at: Date }[]>`
      SELECT min("downloadedAt") AS at FROM "CampaignSend" WHERE "downloadedAt" IS NOT NULL GROUP BY "contactId" HAVING min("downloadedAt") >= ${since}`,
    prisma.promotion.findMany({ where: { date: { gte: new Date(now.getTime() - 14 * 24 * 3600_000) } }, orderBy: { date: 'desc' }, take: 6 }),
    prisma.mailRequest.count({ where: { status: 'suggested' } }),
    prisma.contact.count({ where: { status: 'SUBSCRIBED' } }),
  ]);
  const allPromos = await prisma.promotion.findMany({ select: { code: true, name: true } });
  const promoName = new Map(allPromos.map((p) => [p.code, p.name]));
  const where = (source: string | null, method: string | null) =>
    (source && promoName.get(source.toLowerCase())) || (method?.startsWith('email-') ? 'בקשה במייל' : sourceLabel(source, null));
  const isToday = (d: Date) => israelDay(d) === today;
  const stats = await promoStats(promos.map((p) => p.code));
  res.json({
    now,
    today: {
      visitors: new Set(visits.filter((v) => isToday(v.createdAt)).map((v) => v.visitorId)).size,
      signups: joined.filter((c) => isToday(requestedAt(c))).length,
      downloads: downloads.filter((d) => isToday(d.at)).length,
    },
    lastHour: new Set(visits.filter((v) => v.createdAt.getTime() > now.getTime() - 3600_000).map((v) => v.visitorId)).size,
    lastHourSignups: joined.filter((c) => requestedAt(c).getTime() > now.getTime() - 3600_000).length,
    latest: joined.slice(0, 12).map((c) => ({
      id: c.id, name: c.name || c.email.split('@')[0], at: requestedAt(c), source: where(c.source, c.consentMethod), onList: c.status === 'SUBSCRIBED',
    })),
    promotions: promos.map((p) => ({ id: p.id, name: p.name, day: israelDay(p.date), ...stats.get(p.code)! })),
    waiting,
    subscribers,
  });
});

router.get('/tracking', async (req, res) => {
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 0;
  const from = days ? new Date(Date.now() - days * 24 * 3600_000) : new Date(0);
  const [settings, welcome] = await Promise.all([getMarketingSettings(), getWelcomeCampaign()]);
  // Local copies of the page opened while working on it don't count as visitors.
  // The consult pages (thank-you, pgisha, book) have their own list under פגישות הקפצה and stay out of the landing numbers.
  const realPages = {
    AND: [
      ...(process.env.NODE_ENV === 'production' ? [{ NOT: { page: { startsWith: 'localhost' } } }] : []),
      { NOT: { OR: ['/thank-you', '/pgisha', '/book'].map((p) => ({ page: { contains: p } })) } },
    ],
  };

  const [visits, signups, welcomeRows, downloadRows, recent, people] = await Promise.all([
    prisma.pageVisit.findMany({ where: { createdAt: { gte: from }, ...realPages }, select: { visitorId: true, contactId: true, source: true, referrer: true, createdAt: true }, take: 50_000 }),
    prisma.contact.findMany({ where: guideRequestsSince(from), select: { id: true, createdAt: true, guideRequestedAt: true, consentMethod: true, source: true } }),
    prisma.$queryRaw<{ bounced: number; opened: number }[]>`
      SELECT count(*) FILTER (WHERE status = 'BOUNCED')::int AS bounced, count("openedAt")::int AS opened
      FROM "CampaignSend" WHERE "campaignId" = ${welcome.id} AND "createdAt" >= ${from}`,
    prisma.$queryRaw<{ downloaded: number }[]>`
      SELECT count(DISTINCT "contactId")::int AS downloaded FROM "CampaignSend" WHERE "downloadedAt" >= ${from}`,
    prisma.pageVisit.findMany({
      where: { createdAt: { gte: from }, ...realPages },
      orderBy: { createdAt: 'desc' },
      take: 40,
      include: { contact: { select: { id: true, name: true, email: true } } },
    }),
    prisma.$queryRaw<any[]>`
      SELECT c.id, c.name, c.email, c.status, c.source, c."createdAt",
        (SELECT count(*)::int FROM "PageVisit" v WHERE v."contactId" = c.id) AS visits,
        (SELECT max(v."createdAt") FROM "PageVisit" v WHERE v."contactId" = c.id) AS "lastVisit",
        (SELECT count(*)::int FROM "CampaignSend" s WHERE s."contactId" = c.id AND s.status IN ('SENT','DELIVERED','BOUNCED')) AS "emailsSent",
        (SELECT count(*)::int FROM "CampaignSend" s WHERE s."contactId" = c.id AND s."openedAt" IS NOT NULL) AS "emailsOpened",
        (SELECT max(s."openedAt") FROM "CampaignSend" s WHERE s."contactId" = c.id) AS "lastOpened",
        (SELECT min(s."downloadedAt") FROM "CampaignSend" s WHERE s."contactId" = c.id) AS "downloadedAt"
      FROM "Contact" c
      WHERE c."createdAt" >= ${from}
        OR EXISTS (SELECT 1 FROM "PageVisit" v WHERE v."contactId" = c.id AND v."createdAt" >= ${from})
        OR EXISTS (SELECT 1 FROM "CampaignSend" s WHERE s."contactId" = c.id AND s."createdAt" >= ${from})
      ORDER BY c."createdAt" DESC
      LIMIT 1000`,
  ]);

  const check = await guideCheck();

  // Sources: unique visitors per channel, and how many signed up after arriving through it.
  const promos = await prisma.promotion.findMany({ select: { code: true, name: true, date: true } });
  const promoName = new Map(promos.map((p) => [p.code, p.name]));
  const label = (source: string | null, referrer: string | null) => (source && promoName.get(source.trim().toLowerCase())) || sourceLabel(source, referrer);

  const signedUpAt = new Map(signups.map((s) => [s.id, requestedAt(s).getTime()]));
  const bySource = new Map<string, { visitors: Set<string>; signups: Set<string> }>();
  for (const v of visits) {
    const label_ = label(v.source, v.referrer);
    const row = bySource.get(label_) || { visitors: new Set(), signups: new Set() };
    row.visitors.add(v.visitorId);
    const signedAt = v.contactId ? signedUpAt.get(v.contactId) : undefined;
    if (signedAt !== undefined && v.createdAt.getTime() <= signedAt) row.signups.add(v.contactId!);
    bySource.set(label_, row);
  }
  // Requests by email never visit the page: they count as sign-ups of their own source.
  for (const s of signups) {
    if (!s.consentMethod?.startsWith('email-')) continue;
    const label_ = s.source && promoName.get(s.source) ? promoName.get(s.source)! : 'בקשה במייל';
    const row = bySource.get(label_) || { visitors: new Set(), signups: new Set() };
    row.signups.add(s.id);
    bySource.set(label_, row);
  }
  const sources = [...bySource.entries()]
    .map(([source, r]) => ({ source, visitors: r.visitors.size, signups: r.signups.size }))
    .sort((a, b) => b.visitors - a.visitors);

  // Day by day (Israel dates): unique visitors, sign-ups, first downloads, and the promotions run that day.
  const firstDownloads = await prisma.$queryRaw<{ at: Date }[]>`
    SELECT min("downloadedAt") AS at FROM "CampaignSend" WHERE "downloadedAt" IS NOT NULL GROUP BY "contactId"
    HAVING min("downloadedAt") >= ${from}`;
  const byDay = new Map<string, { visitors: Set<string>; signups: number; downloads: number; promotions: string[] }>();
  const dayRow = (k: string) => {
    let r = byDay.get(k);
    if (!r) { r = { visitors: new Set(), signups: 0, downloads: 0, promotions: [] }; byDay.set(k, r); }
    return r;
  };
  if (days) for (let t = Date.now(); t >= from.getTime() - 12 * 3600_000; t -= 24 * 3600_000) dayRow(israelDay(new Date(t)));
  for (const v of visits) dayRow(israelDay(v.createdAt)).visitors.add(v.visitorId);
  for (const s of signups) dayRow(israelDay(requestedAt(s))).signups++;
  for (const d of firstDownloads) dayRow(israelDay(d.at)).downloads++;
  const fromDay = israelDay(from);
  for (const p of promos) { const k = israelDay(p.date); if (k >= fromDay && k <= israelDay(new Date())) dayRow(k).promotions.push(p.name); }
  const daily = [...byDay.entries()]
    .filter(([k]) => !days || k >= fromDay)
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, r]) => ({ day, visitors: r.visitors.size, signups: r.signups, downloads: r.downloads, promotions: r.promotions }));

  res.json({
    days,
    daily,
    funnel: {
      visitors: new Set(visits.map((v) => v.visitorId)).size,
      visits: visits.length,
      signups: signups.length,
      guideSent: check.rows.filter((r) => r.gotAt && r.gotAt >= from).length,
      guideBounced: welcomeRows[0]?.bounced ?? 0,
      opened: welcomeRows[0]?.opened ?? 0,
      downloaded: downloadRows[0]?.downloaded ?? 0,
    },
    sources,
    recent: recent.map((v) => ({ id: v.id, at: v.createdAt, page: v.page, source: label(v.source, v.referrer), contact: v.contact })),
    people,
    setup: { welcomeId: welcome.id, welcomeActive: welcome.status === 'ACTIVE', guideUrl: settings.guideUrl, guideName: settings.guideName },
  });
});

// Every guide request since the start, and whether the guide reached them: the numbers side by side.
router.get('/guide-check', async (_req, res) => {
  const { rows, ...rest } = await guideCheck();
  res.json(rest);
});

// Sends the guide to people on the list who asked for it and never got it.
router.post('/guide-check/send', async (req, res) => {
  const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 200) : [];
  const { notGot, welcomeActive } = await guideCheck();
  if (!welcomeActive) return res.status(400).json({ error: 'המייל האוטומטי עם המדריך כבוי. צריך להפעיל אותו קודם.' });
  if (!(await sendingDomainStatus()).ready) return res.status(400).json({ error: 'הדומיין לשליחה עוד לא מוכן' });
  const allowed = notGot.filter((r) => r.canSend && ids.includes(r.id));
  for (const r of allowed) {
    // A welcome email that failed goes back to the queue; someone who never had one gets it now.
    const retried = await prisma.campaignSend.updateMany({ where: { contactId: r.id, campaign: { kind: 'WELCOME' }, status: { in: ['FAILED', 'SKIPPED'] } }, data: { status: 'QUEUED', error: null } });
    if (!retried.count) await sendGuideAgain(r.id).catch((e) => console.error('[GUIDE-CHECK]', e?.message || e));
  }
  setTimeout(() => void processQueue(), 500);
  res.json({ sent: allowed.length });
});

router.post('/queue/run', async (_req, res) => {
  void processQueue();
  res.json({ ok: true });
});

export default router;
