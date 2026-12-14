import crypto from 'crypto';
import path from 'path';
import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma';
import { sendEmail } from '../lib/email';
import { rtlText, useFont, toBuffer, FONT_BOLD, FONT_REGULAR } from '../lib/hebrewPdf';
import { QItem, QDef, defFor } from '../data/introQuestionnaire';
import { getAlertSettings, ownerEmailFrame, ownerEmailSection, ownerAppUrl, OWNER_SENDER_NAME } from './alerts';

export type Answers = { biz?: string; name?: string; a?: Record<string, string | boolean> };

// Letters and digits only: a link pasted into an email is linked whole (a trailing - or _ can be left out of the link).
export const newToken = () => crypto.randomBytes(16).toString('hex');

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const short = (t: string) => { const i = t.indexOf('?'); return i > 0 ? t.slice(0, i + 1) : t; };

// Only known fields, trimmed and capped: what the client's browser sends is not trusted.
export function cleanAnswers(def: QDef, raw: any): Answers {
  const src = raw && typeof raw === 'object' ? raw : {};
  const a: Record<string, string | boolean> = {};
  const given = src.a && typeof src.a === 'object' ? src.a : {};
  for (const part of def.parts) for (const q of part.q) {
    const id = `q${q.n}`;
    if (typeof given[id] === 'string' && given[id].trim()) a[id] = given[id].slice(0, 8000);
    (q.o || []).forEach((_, i) => { if (given[`${id}_${i}`] === true) a[`${id}_${i}`] = true; });
  }
  const s = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
  return { biz: s(src.biz), name: s(src.name), a };
}

// The answer as one text, the way the original form put it together.
export function answerOf(q: QItem, ans: Answers) {
  const a = ans.a || {};
  const text = String(a[`q${q.n}`] || '').trim();
  if (!q.o) return text;
  const picked = q.o.filter((_, i) => a[`q${q.n}_${i}`] === true);
  return [picked.join(' / '), text].filter(Boolean).join(' | ');
}

export const countAnswered = (def: QDef, ans: Answers) => def.parts.reduce((n, p) => n + p.q.filter((q) => answerOf(q, ans)).length, 0);

const fmtDate = (d: Date) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);

const MARK = path.join(__dirname, '..', '..', 'assets', 'brand', 'mark-light.png');
const TEAL = '#008396';
const NAVY = '#0A1E3C';
const CYAN = '#5CE1E6';
const INK = NAVY;
const MUTE = '#4b5a72';

export async function buildPdf(def: QDef, client: { fullName: string; businessName?: string | null }, ans: Answers, submittedAt?: Date | null) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 50, bottom: 50, left: 50, right: 50 }, info: { Title: def.title, Author: client.fullName } });
  const full = doc.page.width - 100;

  // Header band
  doc.rect(0, 0, doc.page.width, 110).fill(NAVY);
  doc.rect(0, 110, doc.page.width, 6).fill(CYAN);
  try { doc.image(MARK, 50, 26, { height: 58 }); } catch { /* the PDF still goes out without the mark */ }
  doc.y = 34;
  useFont(doc, FONT_BOLD, 22);
  rtlText(doc, def.title, { color: '#ffffff' });
  useFont(doc, FONT_REGULAR, 12);
  rtlText(doc, [ans.biz || client.businessName, ans.name || client.fullName].filter(Boolean).join(' · '), { color: '#aeedf2' });
  doc.y = 140;

  useFont(doc, FONT_REGULAR, 10);
  rtlText(doc, `נענו ${countAnswered(def, ans)} מתוך ${def.count} שאלות${submittedAt ? ` · נשלח ${fmtDate(submittedAt)}` : ''}`, { color: MUTE });
  doc.y += 6;

  for (const part of def.parts) {
    if (doc.y > doc.page.height - 140) { doc.addPage(); doc.y = doc.page.margins.top; }
    doc.y += 8;
    useFont(doc, FONT_BOLD, 15);
    rtlText(doc, part.t, { color: TEAL });
    const lineY = doc.y - 1;
    doc.moveTo(50, lineY).lineTo(50 + full, lineY).lineWidth(1).strokeColor('#d5f6f9').stroke();
    doc.y += 6;
    for (const q of part.q) {
      if (doc.y > doc.page.height - 110) { doc.addPage(); doc.y = doc.page.margins.top; }
      useFont(doc, FONT_BOLD, 11);
      rtlText(doc, `${q.n}. ${q.t}${q.k ? ' (שאלת מפתח)' : ''}`, { color: INK, lineGap: 2 });
      const a = answerOf(q, ans);
      useFont(doc, FONT_REGULAR, 11);
      rtlText(doc, a || '—', { color: a ? '#333333' : '#a0a7a4', lineGap: 3 });
      doc.y += 7;
    }
  }

  return toBuffer(doc);
}

const fileName = (def: QDef, client: { fullName: string; businessName?: string | null }, ans: Answers) =>
  `${def.title} - ${(ans.biz || client.businessName || client.fullName).replace(/[\\/:*?"<>|]/g, '')}.pdf`;

export async function pdfFor(id: string) {
  const q = await prisma.questionnaire.findUnique({ where: { id }, include: { client: true } });
  if (!q) return null;
  const ans = (q.answers || {}) as Answers;
  const def = defFor(q.kind);
  return { buffer: await buildPdf(def, q.client, ans, q.submittedAt), filename: fileName(def, q.client, ans) };
}

// The owner gets the answers in the email body and as a PDF.
export async function emailOwner(id: string) {
  const q = await prisma.questionnaire.findUnique({ where: { id }, include: { client: true } });
  if (!q) return;
  const ans = (q.answers || {}) as Answers;
  const def = defFor(q.kind);
  const settings = await getAlertSettings();
  if (!settings.email) throw new Error('אין כתובת מייל להתראות');
  const base = await ownerAppUrl();
  const who = ans.biz || q.client.businessName || q.client.fullName;
  const title = `${def.title} התקבל: ${who}`;
  const intro = `${q.client.fullName} ענה על ${q.answered} מתוך ${def.count} שאלות. התשובות כאן ובקובץ PDF המצורף.`;
  const body = def.parts.map((p) => ownerEmailSection(p.t, p.q.map((it) => {
    const a = answerOf(it, ans);
    return a ? `<tr><td style="padding:9px 0;border-bottom:1px solid #e2e8f0;text-align:right;font-size:14px;"><div style="color:#64748b;">${it.n}. ${esc(short(it.t))}</div><div style="margin-top:3px;white-space:pre-wrap;">${esc(a)}</div></td></tr>` : '';
  }).join(''))).join('');
  const pdf = await buildPdf(def, q.client, ans, q.submittedAt);
  await sendEmail(settings.email, title, ownerEmailFrame(title, intro, body, { href: `${base}/clients/${q.clientId}`, label: 'לכרטיס הלקוח' }),
    [{ filename: fileName(def, q.client, ans), content: pdf }], { fromName: OWNER_SENDER_NAME, logAs: 'התראה אליך' });
}

export async function questionnaireLink(token: string) {
  return `${await ownerAppUrl()}/q/${token}`;
}

export const inviteText = (def: QDef, firstName: string, link: string) =>
  `שלום ${firstName},\nלפני פגישת האפיון שלנו, ריכזתי ${def.title} קצר ${def.invite}. כך הפגישה תתחיל מנקודה מתקדמת.\nאפשר למלא בכמה פעמים, התשובות נשמרות.\n${link}`;

// The link to the client by email.
export async function emailClient(id: string) {
  const q = await prisma.questionnaire.findUnique({ where: { id }, include: { client: true } });
  if (!q) throw new Error('not found');
  if (!q.client.email) throw new Error('ללקוח אין מייל. אפשר לשלוח בוואטסאפ');
  const link = await questionnaireLink(q.token);
  const first = q.client.fullName.trim().split(/\s+/)[0];
  const def = defFor(q.kind);
  const html = `<!doctype html><html lang="he" dir="rtl"><body style="margin:0;padding:0;background:#eef6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef6f8;"><tr><td align="center" style="padding:24px 10px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="max-width:560px;background:#ffffff;border-radius:14px;font-family:Arial,Helvetica,sans-serif;color:${INK};">
<tr><td style="background:${INK};border-radius:14px 14px 0 0;border-bottom:6px solid ${CYAN};padding:24px;text-align:right;">
<div style="font-size:22px;font-weight:700;color:#ffffff;">${esc(def.title)}</div>
<div style="font-size:14px;color:#aeedf2;margin-top:6px;">${esc(def.subtitle)}</div></td></tr>
<tr><td style="padding:22px 24px 6px;text-align:right;font-size:16px;line-height:1.7;">
שלום ${esc(first)},<br>לפני שנפגש, ריכזתי שאלון ${esc(def.invite)}. משפט קצר בכל שאלה מספיק, ואפשר למלא בכמה פעמים: התשובות נשמרות.</td></tr>
<tr><td style="padding:16px 24px 26px;text-align:center;">
<a href="${esc(link)}" style="display:inline-block;background:${TEAL};color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;padding:13px 30px;border-radius:10px;">למילוי השאלון</a></td></tr>
</table></td></tr></table></body></html>`;
  await sendEmail(q.client.email, def.title, html, [], { text: inviteText(def, first, link), logAs: 'שאלון היכרות' });
}
