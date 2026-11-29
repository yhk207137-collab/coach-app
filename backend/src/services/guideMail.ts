// "Get the guide by email" for people who have email but no browser (many kosher email accounts).
// A mailto button opens a ready email to the owner's reply address; this module finds those requests
// in the connected Gmail, adds/updates the contact, and sends the welcome email with the guide attached.
import { prisma } from '../lib/prisma';
import { sendEmail, sendingDomainStatus, fromEmailAddress } from '../lib/email';
import { gmailState, listIncomingMail, labelHandled } from './gmailInbox';
import { isQuietTime } from '../assistant/time';
import { getMarketingSettings, getWelcomeCampaign, buildForSend, guideAttachment, getBaseUrl, processQueue } from './marketing';
import { GUIDE_MAIL_SUBJECT, GUIDE_MAIL_SUBJECT_OLD, GUIDE_MAIL_SEARCH, GUIDE_MAIL_NOTICE, GUIDE_MAIL_LABEL, GUIDE_MAIL_SHORT, CONSENT_REPLY_SUBJECT, guideMailButtonHtml, shortSubjectCode } from './guideMailLink';
export * from './guideMailLink';

const LIST = 'המדריך לעמותה מנצחת';
const HOURLY_LIMIT = parseInt(process.env.GUIDE_MAIL_HOURLY_LIMIT || '50');
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;
const CODE_RE = /^[a-z0-9][a-z0-9-]{1,29}$/;

// ── Status (for the screen) ─────────────────────────────────────────────────

export async function guideMailStatus() {
  const [settings, welcome, gm] = await Promise.all([getMarketingSettings(), getWelcomeCampaign(), gmailState()]);
  const connected = gm.address;
  const address = (settings.replyTo || '').trim().toLowerCase();
  const problems: string[] = [];
  if (!address) problems.push('אין כתובת למענה בהגדרות הדיוור. הכפתור צריך כתובת שאליה יישלחו הבקשות.');
  if (!connected && gm.error) problems.push(`ג'ימייל חובר, אבל גוגל לא מאפשר לקרוא ממנו. ייתכן שצריך להפעיל את Gmail API בפרויקט של גוגל (Google Cloud ← APIs & Services ← Enable APIs ← Gmail API). השגיאה מגוגל: ${gm.error}`);
  else if (!connected) problems.push('ג\'ימייל לא מחובר למערכת, ולכן היא לא יכולה לקרוא את הבקשות. לחץ "חיבור ג\'ימייל" והתחבר עם החשבון של ' + (address || 'כתובת המענה') + '.');
  else if (address && connected !== address) problems.push(`הבקשות יישלחו אל ${address}, אבל הג'ימייל שמחובר למערכת הוא ${connected}. צריך שזו תהיה אותה כתובת: לשנות את "כתובת למענה" בהגדרות הדיוור, או לחבר את הג'ימייל הנכון.`);
  if (welcome.status !== 'ACTIVE') problems.push('המייל האוטומטי עם המדריך כבוי. בקשות שיגיעו ימתינו עד שיופעל.');
  if (!settings.guideUrl) problems.push('קובץ המדריך עוד לא הועלה.');
  return { address, gmailAddress: connected, gmailConnected: !!connected, ready: problems.length === 0, problems, welcomeActive: welcome.status === 'ACTIVE' };
}

// ── Handling requests ───────────────────────────────────────────────────────

function parseFrom(from: string) {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const email = (m ? m[2] : from).trim().toLowerCase();
  const name = (m ? m[1] : '').trim();
  return { email, name: name && !name.includes('@') ? name : '' };
}

function parseName(body: string) {
  const m = body.match(/שמי\s*[:：]\s*([^\r\n]*)/);
  const n = (m?.[1] || '').replace(/[_\-–.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return n.length >= 2 && n.length <= 60 ? n : '';
}

const consentLine = (body: string) => body.split(/\r?\n/).find((l) => /(מסכים|מאשר|מאשרת|מאשר\/ת)\s+(לקבל|קבלת)\s+עדכונים/.test(l))?.trim().slice(0, 500) || '';

// What the person wrote above the quoted earlier mail in a reply.
function ownText(body: string) {
  const out: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const l = line.trim();
    if (l.startsWith('>') || /^(On .+wrote:|ב.+כתב(ה)?:|-----Original|From:|מאת:|נשלח:|Sent:)/i.test(l)) break;
    if (l) out.push(l);
  }
  return out.join('\n').slice(0, 600);
}

const CONSENT_WORD = /(^|[\s,.!:"'״])(מאשר|מאשרת|מאשר\/ת|מאשרים|מאושר|כן)(?=[\s,.!:"'״]|$)/;
const NOT_CONSENT = /לא\s*(מאשר|מאשרת|מעוניין|מעוניינת|רוצה)/;
const ASKS_FOR_GUIDE = /(שלח|תשלח|שילחו|שלחו|לקבל|אשמח|מבקש|מבקשת|רוצה|אפשר|מעוניין|מעוניינת)/;
const BAD_SENDER = /(no-?reply|mailer-daemon|postmaster|bounce)/i;

interface Ctx { settings: Awaited<ReturnType<typeof getMarketingSettings>>; welcome: Awaited<ReturnType<typeof getWelcomeCampaign>>; base: string }
interface Request { gmailId: string; email: string; name: string | null; code: string | null; consentText: string }

// Sends the guide to one person and keeps the contact up to date. With consent: through the welcome
// automation (opens and downloads are tracked). Without: directly, with a request to agree to updates.
async function deliverGuide(r: Request, { settings, welcome, base }: Ctx) {
  const consent = !!r.consentText;
  const consentData = consent
    ? { consentAt: new Date(), consentText: r.consentText, consentPage: 'mail', consentIp: '', consentMethod: 'email-request' }
    : {};
  const existing = await prisma.contact.findUnique({ where: { email: r.email } });
  let contact;
  if (!existing) {
    contact = await prisma.contact.create({
      data: {
        email: r.email, name: r.name, source: r.code || 'בקשה במייל', tags: [LIST],
        status: consent ? 'SUBSCRIBED' : 'NO_CONSENT',
        ...(consent ? consentData : { consentMethod: 'email-request-no-list' }),
      },
    });
  } else {
    const rejoin = consent && ['UNSUBSCRIBED', 'NO_CONSENT', 'BOUNCED'].includes(existing.status);
    contact = await prisma.contact.update({
      where: { id: existing.id },
      data: {
        name: existing.name || r.name,
        tags: existing.tags.includes(LIST) ? existing.tags : [...existing.tags, LIST],
        ...(rejoin ? { status: 'SUBSCRIBED', unsubscribedAt: null, ...consentData } : {}),
      },
    });
  }
  const alreadyWelcomed = await prisma.campaignSend.findUnique({ where: { campaignId_contactId: { campaignId: welcome.id, contactId: contact.id } } });
  if (contact.status === 'SUBSCRIBED' && !alreadyWelcomed) {
    await prisma.campaignSend.create({ data: { campaignId: welcome.id, contactId: contact.id, email: r.email } });
    return { status: 'queued', contactId: contact.id };
  }
  const design: any = welcome.design && typeof welcome.design === 'object' ? welcome.design : { blocks: [] };
  const withAsk = contact.status === 'SUBSCRIBED' ? design : { ...design, blocks: [...(design.blocks || []), { id: 'consent-ask', type: 'consentAsk' }] };
  // Someone not on the list is told the true reason for this email: they asked for the guide.
  const footerSettings = contact.status === 'SUBSCRIBED' ? settings : { ...settings, reason: 'קיבלת את המייל הזה כי ביקשת את המדריך במייל.' };
  const built = buildForSend({ ...welcome, design: withAsk }, contact, null, base, footerSettings);
  await sendEmail(r.email, built.subject, built.html, await guideAttachment(settings), {
    logAs: 'המדריך (בקשה במייל)',
    logGroup: `campaign:${welcome.id}`,
    fromName: welcome.fromName || settings.senderName,
    replyTo: settings.replyTo || undefined,
    text: built.text,
    idempotencyKey: `guide-mail-${r.gmailId}`,
  });
  return { status: 'sent', contactId: contact.id };
}

async function promoCode(subject: string) {
  const tag = subject.match(/\[([a-z0-9-]{2,30})\]/i)?.[1]?.toLowerCase();
  return tag && CODE_RE.test(tag) && (await prisma.promotion.findUnique({ where: { code: tag } })) ? tag : null;
}

const recentlyGot = (email: string) =>
  prisma.mailRequest.findFirst({ where: { email, status: { in: ['queued', 'sent'] }, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } } });

let running = false;

export async function processGuideMailRequests() {
  if (running) return { handled: 0, consents: 0, suggested: 0, skipped: 'busy' as const };
  running = true;
  let handled = 0, consents = 0, suggested = 0;
  try {
    const status = await guideMailStatus();
    if (!status.address || !status.gmailAddress || status.gmailAddress !== status.address) return { handled, consents, suggested, skipped: 'not-connected' as const };
    if (!status.welcomeActive) return { handled, consents, suggested, skipped: 'welcome-off' as const };
    if (!(await sendingDomainStatus()).ready) return { handled, consents, suggested, skipped: 'domain' as const };

    const own = new Set([status.address, status.gmailAddress, fromEmailAddress().toLowerCase()]);
    const ctx: Ctx = { settings: await getMarketingSettings(), welcome: await getWelcomeCampaign(), base: await getBaseUrl() };
    const seenIn = async (ids: string[]) => new Set((await prisma.mailRequest.findMany({ where: { gmailId: { in: ids } }, select: { gmailId: true } })).map((r) => r.gmailId));
    const notAPerson = (email: string, automatic: boolean) => automatic || !EMAIL_RE.test(email) || own.has(email) || BAD_SENDER.test(email);

    // 1. Requests sent with the button's subject.
    const messages = await listIncomingMail(`{subject:"${GUIDE_MAIL_SEARCH}" subject:${GUIDE_MAIL_SHORT}} newer_than:14d -in:sent -in:drafts -in:chats`, 50);
    const seen = await seenIn(messages.map((m) => m.id));
    for (const msg of messages.reverse()) { // oldest first
      if (seen.has(msg.id)) continue;
      const lastHour = await prisma.mailRequest.count({ where: { status: { in: ['queued', 'sent'] }, createdAt: { gte: new Date(Date.now() - 3600_000) } } });
      if (lastHour >= HOURLY_LIMIT) break; // the rest wait for the next round

      const { email, name: fromName } = parseFrom(msg.from);
      const subject = msg.subject.trim();
      const short = shortSubjectCode(subject);
      const consentInSubject = subject.startsWith(GUIDE_MAIL_SUBJECT);
      const subjectOk = consentInSubject || !!short || subject.startsWith(GUIDE_MAIL_SUBJECT_OLD);
      const record = (st: string, extra: Record<string, unknown> = {}) =>
        prisma.mailRequest.create({ data: { gmailId: msg.id, email: email.slice(0, 120), receivedAt: msg.receivedAt, status: st, subject: subject.slice(0, 200), ...extra } });

      if (!subjectOk || notAPerson(email, msg.automatic)) {
        await record('ignored', { note: !subjectOk ? 'נושא אחר' : msg.automatic ? 'תשובה אוטומטית' : 'כתובת שולח לא מתאימה' });
        // A mail with another subject is not ours to file away: it stays in the inbox as it was.
        if (subjectOk) await labelHandled(msg.id, GUIDE_MAIL_LABEL).catch(() => undefined);
        continue;
      }
      const name = parseName(msg.body) || fromName || null;
      // The subject itself says "and updates by email" (with the notice under the button); an older button's
      // request counts only when its body still has the consent sentence.
      const consentText = consentInSubject || short
        ? `שלח/ה מייל בנושא "${subject}"${short ? ' (הקישור הקצר)' : ''}. ליד ${short ? 'הקישור' : 'הכפתור'} נכתב: "${GUIDE_MAIL_NOTICE}"${consentLine(msg.body) ? ` ובגוף המייל: "${consentLine(msg.body)}"` : ''}`.slice(0, 500)
        : consentLine(msg.body);
      const code = short ? (short.code && (await prisma.promotion.findUnique({ where: { code: short.code } })) ? short.code : null) : await promoCode(subject);
      if (await recentlyGot(email)) {
        await record('duplicate', { name, code, consent: !!consentText, note: 'כבר קיבל את המדריך ב־24 השעות האחרונות' });
        await labelHandled(msg.id, GUIDE_MAIL_LABEL).catch(() => undefined);
        continue;
      }
      try {
        const done = await deliverGuide({ gmailId: msg.id, email, name, code, consentText }, ctx);
        await record(done.status, { name, code, consent: !!consentText, contactId: done.contactId, consentText: consentText || null });
        handled++;
      } catch (err: any) {
        await record('failed', { name, code, consent: !!consentText, note: String(err?.message || err).slice(0, 300) }).catch(() => undefined);
        console.error('[GUIDE-MAIL] request failed', msg.id, err?.message || err);
      }
      await labelHandled(msg.id, GUIDE_MAIL_LABEL).catch((e) => console.error('[GUIDE-MAIL] label:', e?.message || e));
    }

    // 2. Consent given afterwards: a reply "מאשר" (or the consent button) from someone who got the guide without it.
    const waiting = await prisma.contact.findMany({
      where: { status: { in: ['NO_CONSENT', 'UNSUBSCRIBED'] }, email: { in: (await prisma.mailRequest.findMany({ where: { consent: false, status: 'sent', createdAt: { gte: new Date(Date.now() - 30 * 24 * 3600_000) } }, select: { email: true }, distinct: ['email'], take: 40 })).map((r) => r.email) } },
      select: { id: true, email: true },
    });
    if (waiting.length) {
      const byEmail = new Map(waiting.map((c) => [c.email, c.id]));
      const replies = await listIncomingMail(`newer_than:30d -in:sent -in:drafts -in:chats from:(${waiting.map((c) => c.email).join(' OR ')})`, 50);
      const seenReplies = await seenIn(replies.map((m) => m.id));
      for (const msg of replies.reverse()) {
        if (seenReplies.has(msg.id)) continue;
        const { email } = parseFrom(msg.from);
        const contactId = byEmail.get(email);
        if (!contactId || msg.automatic) continue;
        const text = ownText(msg.body);
        const viaButton = msg.subject.includes(CONSENT_REPLY_SUBJECT);
        const agreed = (viaButton || CONSENT_WORD.test(text)) && !NOT_CONSENT.test(text);
        const base = { gmailId: msg.id, email, receivedAt: msg.receivedAt, subject: msg.subject.slice(0, 200), snippet: text.slice(0, 300) || null };
        if (!agreed) {
          // A question or other answer: left in the inbox, untouched, for the owner to read.
          await prisma.mailRequest.create({ data: { ...base, status: 'skip', note: 'תשובה בלי אישור' } });
          continue;
        }
        const proof = (viaButton ? `שלח/ה מייל בנושא "${msg.subject.trim()}"` : 'השיב/ה למייל המדריך') + (text ? `: "${text.split('\n')[0].slice(0, 200)}"` : '');
        await prisma.contact.update({
          where: { id: contactId },
          data: { status: 'SUBSCRIBED', unsubscribedAt: null, consentAt: msg.receivedAt, consentText: proof.slice(0, 500), consentPage: 'mail', consentIp: '', consentMethod: 'email-reply' },
        });
        await prisma.mailRequest.create({ data: { ...base, status: 'consent', consent: true, contactId, consentText: proof.slice(0, 500) } });
        byEmail.delete(email);
        await labelHandled(msg.id, GUIDE_MAIL_LABEL).catch(() => undefined);
        consents++;
      }
    }

    // 3. Mails written freely that look like a request for the guide: kept for the owner to approve.
    const free = await listIncomingMail(`newer_than:14d -in:sent -in:drafts -in:chats -label:"${GUIDE_MAIL_LABEL}" -subject:"${GUIDE_MAIL_SEARCH}" -subject:${GUIDE_MAIL_SHORT} -subject:"${CONSENT_REPLY_SUBJECT}" מדריך`, 25);
    const seenFree = await seenIn(free.map((m) => m.id));
    for (const msg of free) {
      if (seenFree.has(msg.id)) continue;
      const { email, name: fromName } = parseFrom(msg.from);
      const text = ownText(msg.body);
      const base = { gmailId: msg.id, email: email.slice(0, 120), receivedAt: msg.receivedAt, subject: msg.subject.slice(0, 200), snippet: text.slice(0, 300) || null };
      const looksLikeRequest = /מדריך/.test(`${msg.subject} ${text}`) && ASKS_FOR_GUIDE.test(`${msg.subject} ${text}`);
      if (notAPerson(email, msg.automatic) || !looksLikeRequest) {
        await prisma.mailRequest.create({ data: { ...base, status: 'skip' } });
        continue;
      }
      await prisma.mailRequest.create({
        data: { ...base, status: 'suggested', name: parseName(msg.body) || fromName || null, code: await promoCode(msg.subject), consentText: consentLine(text) || null },
      });
      suggested++;
    }

    if (handled) setTimeout(() => void processQueue(), 500);
    return { handled, consents, suggested, skipped: null };
  } finally {
    running = false;
  }
}

// The owner's answer to a mail that looked like a request.
export async function approveSuggestion(id: string) {
  const row = await prisma.mailRequest.findUnique({ where: { id } });
  if (!row || row.status !== 'suggested') throw new Error('הבקשה כבר טופלה');
  const ctx: Ctx = { settings: await getMarketingSettings(), welcome: await getWelcomeCampaign(), base: await getBaseUrl() };
  if (ctx.welcome.status !== 'ACTIVE') throw new Error('המייל האוטומטי עם המדריך כבוי');
  if (await recentlyGot(row.email)) {
    await prisma.mailRequest.update({ where: { id }, data: { status: 'duplicate', note: 'כבר קיבל את המדריך ב־24 השעות האחרונות' } });
    return { status: 'duplicate' };
  }
  const consentText = row.consentText ? `כתב/ה במייל: "${row.consentText}"` : '';
  const done = await deliverGuide({ gmailId: row.gmailId, email: row.email, name: row.name, code: row.code, consentText }, ctx);
  await prisma.mailRequest.update({ where: { id }, data: { status: done.status, contactId: done.contactId, consent: !!consentText, note: 'אושר ידנית' } });
  await labelHandled(row.gmailId, GUIDE_MAIL_LABEL).catch(() => undefined);
  setTimeout(() => void processQueue(), 500);
  return { status: done.status };
}

export async function dismissSuggestion(id: string) {
  await prisma.mailRequest.updateMany({ where: { id, status: 'suggested' }, data: { status: 'dismissed' } });
}

// How often to look for requests: every 5 minutes in the two days after a promotion (when most
// requests arrive) or right after one came in, every 30 minutes otherwise, and not at all on
// Shabbat / Yom Tov (requests from then are handled when it ends).
const FAST = 5 * 60_000, SLOW = 30 * 60_000;

export async function guideMailSchedule(now = new Date()) {
  if (isQuietTime(now)) return { mode: 'quiet' as const, every: 0, label: 'מושהה בשבת ובחג. הבקשות יטופלו במוצאי שבת או חג.' };
  const [promo, recent] = await Promise.all([
    prisma.promotion.findFirst({ where: { date: { gte: new Date(now.getTime() - 2 * 24 * 3600_000), lte: new Date(now.getTime() + 12 * 3600_000) } }, select: { name: true } }),
    prisma.mailRequest.findFirst({ where: { status: { in: ['queued', 'sent'] }, createdAt: { gte: new Date(now.getTime() - 2 * 3600_000), lte: now } }, select: { id: true } }),
  ]);
  if (promo) return { mode: 'fast' as const, every: FAST, label: `נבדק כל 5 דקות, כי יש פרסום מהיומיים האחרונים ("${promo.name}").` };
  if (recent) return { mode: 'fast' as const, every: FAST, label: 'נבדק כל 5 דקות, כי הגיעו בקשות בשעתיים האחרונות.' };
  return { mode: 'slow' as const, every: SLOW, label: 'נבדק כל חצי שעה. ביומיים שאחרי פרסום – כל 5 דקות.' };
}

let lastRound = 0;
export function startGuideMailWorker() {
  const tick = async () => {
    try {
      const { every } = await guideMailSchedule();
      if (!every || Date.now() - lastRound < every - 30_000) return;
      lastRound = Date.now();
      await processGuideMailRequests();
    } catch (e: any) {
      console.error('[GUIDE-MAIL] round failed:', e?.message || e);
    }
  };
  setTimeout(() => void tick(), 60_000);
  setInterval(() => void tick(), FAST);
}

export const guideMailButtonPreview = (to: string, code?: string | null) =>
  `<!doctype html><html dir="rtl"><body style="margin:0;padding:24px;background:#f1f5f9;">${guideMailButtonHtml(to, code)}</body></html>`;
