// Free consult meetings ("פגישת הקפצה"): availability from Google Calendar, booking, the reminder
// sequence (warm-up email, confirmation request, last reminder) and the counter of places left.
// Every time is Israel time.
import { google } from 'googleapis';
import { ConsultBooking, ConsultStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { sendEmail } from '../lib/email';
import { getBaseUrl } from './marketing';
import { getAuthorizedClient } from './calendar';
import { dayKey, isQuietTime, getAlertSettings, ownerEmailFrame, ownerEmailSection, ownerAppUrl, OWNER_SENDER_NAME, whatsappLink } from './alerts';
// Israeli phone numbers compared by digits only (050-1234567 = +972501234567).
export function phoneDigits(v: string | null | undefined) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = '972' + d.slice(1);
  return d;
}

const TZ = 'Asia/Jerusalem';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ── Settings (all editable from the settings screen) ────────────────────────

export interface ConsultHours { day: number; on: boolean; from: string; to: string } // day: 0 = Sunday
export interface ConsultSettings {
  open: boolean;
  maxMeetings: number;
  duration: number;
  step: number;          // minutes between possible start times
  minNoticeHours: number;
  horizonDays: number;
  hours: ConsultHours[];
  closedDays: string[];  // "2026-11-18": days the owner marked as full (vacation etc.)
  meetingLink: string;   // fixed link (Zoom etc.); empty = a Google Meet link per meeting
  bookingPageUrl: string;
  warmSubject: string;
  warmBody: string;
  confirmSubject: string;
  confirmText: string;
  finalSubject: string;
  finalText: string;
}

export const DEFAULT_CONSULT_SETTINGS: ConsultSettings = {
  open: true,
  maxMeetings: 0, // 0 = no limit
  duration: 40,
  step: 60,
  minNoticeHours: 3,
  horizonDays: 21,
  hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, on: day <= 4, from: '09:00', to: '17:00' })),
  closedDays: [],
  meetingLink: '',
  bookingPageUrl: 'https://yehoshua.co.il/book.html',
  warmSubject: 'לקראת הפגישה שלנו ב{יום}',
  warmBody: [
    'שלום {שם},',
    'שמח שקבעת. לפני שניפגש, רציתי לשתף אותך במחשבה אחת מהמדריך, שעולה הרבה בשיחות עם מנהלי עמותות.',
    'הרבה פעמים נכנסים לשיחה עם תורם בתחושה של "אולי אני מפריע לו". ומהרגע הזה, השיחה נשמעת כמו בקשת טובה.',
    'אפשר לראות את זה גם אחרת: התורם מקבל הזדמנות להיות שותף בעשייה שחשובה לו.',
    'אם מתאים לך, לפני השיחה הבאה עם תורם נסה לכתוב משפט אחד שמתחיל במילים "אני מציע לך להיות שותף ב...", ותראה איך זה מרגיש.',
    'ולקראת הפגישה, אם בא לך לחשוב על זה: מה הכי מעסיק אותך היום ב{שם_העמותה}?',
    'נתראה ב{יום} ב-{שעה}.',
    'יהושע כהן',
  ].join('\n\n'),
  confirmSubject: '{מתי} ב-{שעה} נפגשים. מאשרים הגעה?',
  confirmText: 'שלום {שם}, {מתי} ב-{שעה} אנחנו נפגשים לשיחה על {שם_העמותה}.\nמגיעים? לחצו על הכפתור לאישור.\nצריך להזיז? לחצו כאן: {קישור_לשינוי}',
  finalSubject: 'עוד שעתיים נפגשים, ב-{שעה}',
  finalText: '{שם}, עוד שעתיים נפגשים, ב-{שעה}. הקישור לפגישה: {קישור_לפגישה}. אם יש שאלה שמעסיקה אותך עכשיו בעמותה, אפשר להביא אותה איתך.',
};

// The earlier default texts: a saved copy nobody edited switches to the current wording.
const OLD_DEFAULT_TEXTS: Partial<ConsultSettings> = {
  warmSubject: 'לפני שאנחנו נפגשים, הדבר האחד שמשנה כל פגישה עם תורם',
  warmBody: [
    'שלום {שם},',
    'שמח שקבעת. לפני שנשב יחד, רציתי לשתף אותך בדבר אחד מהמדריך, שאני רואה שוב ושוב אצל מנהלי עמותות.',
    'רוב המנהלים נכנסים לשיחה עם תורם עם מחשבה קטנה בראש: "אולי אני מפריע לו? אולי הוא כבר תרם מספיק?". ומהרגע הזה, כל השיחה נשמעת כמו בקשת טובה.',
    'אבל אתה לא מגיע לבקש טובה. אתה מגיע להעניק לתורם הזדמנות להיות שותף בעשייה גדולה. לו יש את הכסף, ולך יש את השליחות ואת היכולת להפוך אותו לחיים טובים יותר.',
    'כלי קטן ליישום כבר השבוע: לפני השיחה הבאה עם תורם, כתוב משפט אחד שמתחיל במילים "אני מציע לך להיות שותף ב...". קרא אותו לעצמך לפני שאתה מרים טלפון, ושים לב איך הטון שלך משתנה.',
    'ושאלה אחת לחשוב עליה לקראת הפגישה: מה הדבר שהכי תוקע היום את {שם_העמותה}, ואם הוא היה נפתר מחר בבוקר, מה היה משתנה?',
    'נתראה ב{יום} ב-{שעה}. 40 דקות שיכולות לשנות את הכיוון של {שם_העמותה}.',
    'יהושע כהן',
  ].join('\n\n'),
  confirmSubject: '{מתי} ב-{שעה} נפגשים. מאשרים הגעה?',
  confirmText: 'שלום {שם}, {מתי} ב-{שעה} אנחנו נפגשים, ואני כבר מחכה! 40 דקות שבהן נבנה יחד את הצעד הבא שיקפיץ את {שם_העמותה} קדימה.\nמגיעים? לחצו על הכפתור לאישור.\nצריך להזיז? לחצו כאן: {קישור_לשינוי}',
  finalSubject: 'עוד שעתיים נפגשים, ב-{שעה}',
  finalText: '{שם}, עוד שעתיים נפגשים! 🙌 {שעה}. הקישור לפגישה: {קישור_לפגישה}. כדאי להגיע עם השאלה שהכי מעסיקה אתכם כרגע בעמותה.',
};

const SETTINGS_KEY = 'consult_settings';
const clean = (v: unknown, max: number) => String(v ?? '').slice(0, max);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const int = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};

export async function getConsultSettings(): Promise<ConsultSettings> {
  const row = await prisma.setting.findUnique({ where: { key: SETTINGS_KEY } });
  const saved = row ? JSON.parse(row.value) : {};
  // Reminders go by email only: an old saved text that asked to reply "1" gets the button wording.
  if (typeof saved.confirmText === 'string') saved.confirmText = saved.confirmText.replace('השיבו 1 לאישור.', 'לחצו על הכפתור לאישור.');
  for (const [k, v] of Object.entries(OLD_DEFAULT_TEXTS)) if (saved[k] === v) delete saved[k];
  // The first offer was capped at 15; the owner asked for no cap (a number other than 15 he set himself stays).
  if (saved.maxMeetings === 15) delete saved.maxMeetings;
  return { ...DEFAULT_CONSULT_SETTINGS, ...saved };
}

export async function saveConsultSettings(patch: Partial<ConsultSettings>) {
  const cur = await getConsultSettings();
  const next: ConsultSettings = {
    open: patch.open !== undefined ? !!patch.open : cur.open,
    maxMeetings: patch.maxMeetings !== undefined ? int(patch.maxMeetings, 0, 1000, cur.maxMeetings) : cur.maxMeetings,
    duration: patch.duration !== undefined ? int(patch.duration, 10, 240, cur.duration) : cur.duration,
    step: patch.step !== undefined ? int(patch.step, 10, 240, cur.step) : cur.step,
    minNoticeHours: patch.minNoticeHours !== undefined ? int(patch.minNoticeHours, 0, 168, cur.minNoticeHours) : cur.minNoticeHours,
    horizonDays: patch.horizonDays !== undefined ? int(patch.horizonDays, 1, 90, cur.horizonDays) : cur.horizonDays,
    hours: Array.isArray(patch.hours)
      ? DEFAULT_CONSULT_SETTINGS.hours.map((d) => {
        const h: any = patch.hours!.find((x: any) => Number(x?.day) === d.day) || {};
        const from = TIME_RE.test(h.from) ? h.from : d.from;
        const to = TIME_RE.test(h.to) ? h.to : d.to;
        return { day: d.day, on: !!h.on, from, to };
      })
      : cur.hours,
    // Changed only through setClosedDay, so saving the settings form never undoes a day just closed.
    closedDays: cur.closedDays,
    meetingLink: patch.meetingLink !== undefined ? clean(patch.meetingLink, 300).trim() : cur.meetingLink,
    bookingPageUrl: patch.bookingPageUrl !== undefined ? clean(patch.bookingPageUrl, 300).trim() || DEFAULT_CONSULT_SETTINGS.bookingPageUrl : cur.bookingPageUrl,
    warmSubject: patch.warmSubject !== undefined ? clean(patch.warmSubject, 200) : cur.warmSubject,
    warmBody: patch.warmBody !== undefined ? clean(patch.warmBody, 6000) : cur.warmBody,
    confirmSubject: patch.confirmSubject !== undefined ? clean(patch.confirmSubject, 200) : cur.confirmSubject,
    confirmText: patch.confirmText !== undefined ? clean(patch.confirmText, 1000) : cur.confirmText,
    finalSubject: patch.finalSubject !== undefined ? clean(patch.finalSubject, 200) : cur.finalSubject,
    finalText: patch.finalText !== undefined ? clean(patch.finalText, 1000) : cur.finalText,
  };
  await prisma.setting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
  slotCache = null;
  return next;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// Mark one day as full (no new bookings) or open it again. Past days drop off the list.
export async function setClosedDay(day: string, closed: boolean, now = new Date()) {
  if (!DAY_RE.test(day)) throw new ConsultError('bad-day');
  const cur = await getConsultSettings();
  const today = dayKey(now);
  const set = new Set((cur.closedDays || []).filter((d) => DAY_RE.test(d) && d >= today));
  if (closed) set.add(day); else set.delete(day);
  const next = { ...cur, closedDays: [...set].sort() };
  await prisma.setting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
  slotCache = null;
  return next.closedDays;
}

// ── Israel-time helpers ─────────────────────────────────────────────────────

const partsFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function tzOffset(d: Date) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000;
}
// "2026-11-17" + "10:00" in Israel → the moment
export function israelTime(day: string, time: string) {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let t = guess - tzOffset(new Date(guess));
  t = guess - tzOffset(new Date(t));
  return new Date(t);
}
const hhmmFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const hhmm = (d: Date) => hhmmFmt.format(d);
const HEB_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const dateLabel = (d: Date) => { const k = dayKey(d); return `${Number(k.slice(8))}/${Number(k.slice(5, 7))}`; };
export const dayName = (d: Date) => `יום ${HEB_DAYS[weekdayOf(dayKey(d))]}`;
// "מחר", "היום" or "ביום ראשון", from the moment the message goes out
function relativeDay(start: Date, now: Date) {
  const diff = Math.round((Date.parse(dayKey(start)) - Date.parse(dayKey(now))) / DAY);
  if (diff === 0) return 'היום';
  if (diff === 1) return 'מחר';
  return `ב${dayName(start)}`;
}

// A planned send that falls on Shabbat or Yom Tov goes out before it starts.
export function beforeRest(t: Date) {
  let x = t.getTime();
  for (let i = 0; i < 4 * 24 * 4 && isQuietTime(new Date(x)); i++) x -= 15 * MIN;
  return new Date(x);
}

// ── Availability ────────────────────────────────────────────────────────────

const ACTIVE: ConsultStatus[] = ['BOOKED', 'CONFIRMED', 'NOT_CONFIRMED'];
let slotCache: { at: number; slots: Date[]; google: boolean } | null = null;

async function googleBusy(from: Date, to: Date): Promise<{ start: number; end: number }[] | null> {
  if (!process.env.GOOGLE_CLIENT_ID) return null;
  const auth = await getAuthorizedClient().catch(() => null);
  if (!auth) return null;
  try {
    const cal = google.calendar({ version: 'v3', auth });
    const r = await cal.freebusy.query({ requestBody: { timeMin: from.toISOString(), timeMax: to.toISOString(), timeZone: TZ, items: [{ id: 'primary' }] } });
    return (r.data.calendars?.primary?.busy || []).map((b) => ({ start: Date.parse(b.start!), end: Date.parse(b.end!) }));
  } catch (e: any) {
    console.error('[CONSULT] Google free/busy failed:', e?.message || e);
    return null;
  }
}

export async function freeSlots(now = new Date(), opts: { fresh?: boolean; ignoreBookingId?: string } = {}) {
  if (!opts.fresh && !opts.ignoreBookingId && slotCache && Date.now() - slotCache.at < 60_000) return slotCache;
  const s = await getConsultSettings();
  const today = dayKey(now);
  const until = new Date(now.getTime() + (s.horizonDays + 1) * DAY);
  const [busyGoogle, bookings] = await Promise.all([
    googleBusy(now, until),
    prisma.consultBooking.findMany({ where: { status: { in: ACTIVE }, start: { gte: new Date(now.getTime() - 4 * HOUR) } }, select: { id: true, start: true, duration: true, googleEventId: true } }),
  ]);
  const busy = [
    ...(busyGoogle || []),
    // Our own bookings count even when Google is unreachable.
    ...bookings.filter((b) => b.id !== opts.ignoreBookingId).map((b) => ({ start: b.start.getTime(), end: b.start.getTime() + b.duration * MIN })),
  ];
  // A booking being moved still sits in Google; free its old time.
  const own = opts.ignoreBookingId ? bookings.find((b) => b.id === opts.ignoreBookingId) : null;
  const busyFinal = own ? busy.filter((b) => !(b.start === own.start.getTime() && b.end === own.start.getTime() + own.duration * MIN)) : busy;

  const earliest = now.getTime() + s.minNoticeHours * HOUR;
  const slots: Date[] = [];
  for (let i = 0; i <= s.horizonDays; i++) {
    const day = addDays(today, i);
    const h = s.hours.find((x) => x.day === weekdayOf(day));
    if (!h?.on || (s.closedDays || []).includes(day)) continue;
    const [fh, fm] = h.from.split(':').map(Number);
    const [th, tm] = h.to.split(':').map(Number);
    for (let m = fh * 60 + fm; m + s.duration <= th * 60 + tm; m += s.step) {
      const t = israelTime(day, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
      const end = t.getTime() + s.duration * MIN;
      if (t.getTime() < earliest) continue;
      if (isQuietTime(t) || isQuietTime(new Date(end))) continue;
      if (busyFinal.some((b) => b.start < end && b.end > t.getTime())) continue;
      slots.push(t);
    }
  }
  const result = { at: Date.now(), slots, google: busyGoogle !== null };
  if (!opts.ignoreBookingId) slotCache = result;
  return result;
}

export async function placesLeft() {
  const s = await getConsultSettings();
  const taken = await prisma.consultBooking.count({ where: { status: { not: 'CANCELED' } } });
  // maxMeetings 0 = no limit: only the on/off switch and the closed days decide.
  const limited = s.maxMeetings > 0;
  const left = limited ? Math.max(0, s.maxMeetings - taken) : null;
  return { max: limited ? s.maxMeetings : null, taken, left, open: s.open && (left === null || left > 0), duration: s.duration };
}

// ── Google Calendar event ───────────────────────────────────────────────────

async function calendarApi() {
  if (!process.env.GOOGLE_CLIENT_ID) return null;
  const auth = await getAuthorizedClient().catch(() => null);
  return auth ? google.calendar({ version: 'v3', auth }) : null;
}

const eventBody = (b: { name: string; phone: string; email: string; org: string; role?: string | null; about?: string | null; start: Date; duration: number }, link: string) => ({
  summary: `פגישת הקפצה – ${b.org} (${b.name})`,
  description: [`פגישת ייעוץ חינם, ${b.duration} דקות`, `שם: ${b.name}${b.role ? `, ${b.role}` : ''}`, `עמותה: ${b.org}`, b.about ? `רקע: ${b.about}` : '', `טלפון: ${b.phone}`, `מייל: ${b.email}`, link ? `קישור: ${link}` : ''].filter(Boolean).join('\n'),
  start: { dateTime: b.start.toISOString(), timeZone: TZ },
  end: { dateTime: new Date(b.start.getTime() + b.duration * MIN).toISOString(), timeZone: TZ },
  attendees: [{ email: b.email, displayName: b.name }],
  ...(link ? { location: link } : {}),
});

async function createEvent(b: { name: string; phone: string; email: string; org: string; role?: string | null; about?: string | null; start: Date; duration: number }, fixedLink: string) {
  const cal = await calendarApi();
  if (!cal) return { eventId: null as string | null, meetLink: fixedLink || null };
  try {
    const r = await cal.events.insert({
      calendarId: 'primary',
      sendUpdates: 'all',
      conferenceDataVersion: fixedLink ? 0 : 1,
      requestBody: {
        ...eventBody(b, fixedLink),
        ...(fixedLink ? {} : { conferenceData: { createRequest: { requestId: `consult-${Date.now()}-${Math.random().toString(36).slice(2)}`, conferenceSolutionKey: { type: 'hangoutsMeet' } } } }),
      },
    });
    return { eventId: r.data.id || null, meetLink: fixedLink || r.data.hangoutLink || null };
  } catch (e: any) {
    console.error('[CONSULT] Google event failed:', e?.message || e);
    return { eventId: null, meetLink: fixedLink || null };
  }
}

// ── Lead card log ───────────────────────────────────────────────────────────

export async function logToCard(booking: Pick<ConsultBooking, 'leadId'>, type: string, notes: string, done = true) {
  await prisma.leadActivity.create({ data: { leadId: booking.leadId, type, notes: notes.slice(0, 4000), done } });
}

// ── Texts ───────────────────────────────────────────────────────────────────

export function fillText(text: string, b: ConsultBooking, s: ConsultSettings, now: Date, html = false) {
  const first = b.name.trim().split(/\s+/)[0];
  const values: Record<string, string> = {
    'שם': first,
    'שם_מלא': b.name,
    'שם_העמותה': b.org,
    'יום': dayName(b.start),
    'תאריך': dateLabel(b.start),
    'שעה': hhmm(b.start),
    'מתי': relativeDay(b.start, now),
    'קישור_לשינוי': manageUrl(b, s),
    'קישור_לפגישה': b.meetLink || 'יישלח אליך בנפרד',
    'משך': String(b.duration),
  };
  if (!html) return text.replace(/\{([^{}]+)\}/g, (m, k) => (k in values ? values[k] : m));
  // Inside the email, links become real links.
  const link = (href: string, label: string) => `<a href="${esc(href)}" style="color:#007f91;font-weight:bold;">${label}</a>`;
  const htmlValues: Record<string, string> = {
    'קישור_לשינוי': link(manageUrl(b, s), 'לבחירת מועד חדש'),
    'קישור_לפגישה': b.meetLink ? link(b.meetLink, 'לכניסה לפגישה') : 'יישלח אליך בנפרד',
  };
  return esc(text).replace(/\{([^{}]+)\}/g, (m, k) => (k in htmlValues ? htmlValues[k] : k in values ? esc(values[k]) : m));
}
export const confirmUrl = (b: Pick<ConsultBooking, 'token'>, s: ConsultSettings) => `${s.bookingPageUrl}${s.bookingPageUrl.includes('?') ? '&' : '?'}c=${b.token}`;
export const manageUrl = (b: Pick<ConsultBooking, 'token'>, s: ConsultSettings) => `${s.bookingPageUrl}${s.bookingPageUrl.includes('?') ? '&' : '?'}r=${b.token}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
// bodyHtml is already escaped (fillText(..., true)). button: a big call to action under the text.
// pixel: the address of a tiny image that tells the system when the email was opened.
function emailHtml(bodyHtml: string, b: ConsultBooking, s: ConsultSettings, button?: { href: string; label: string }, pixel?: string) {
  const paras = bodyHtml.split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.7;color:#1e293b;">${p.replace(/\n/g, '<br>')}</p>`).join('')
    + (button ? `<p style="margin:8px 0 18px;"><a href="${esc(button.href)}" style="display:inline-block;background:#0A1E3C;color:#ffffff;text-decoration:none;font-weight:bold;font-size:17px;padding:14px 30px;border-radius:12px;">${esc(button.label)}</a></p>` : '');
  return `<!doctype html><html lang="he" dir="rtl"><body style="margin:0;padding:0;background:#f4f1ea;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="max-width:600px;background:#ffffff;border-radius:16px;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="background:#0A1E3C;border-radius:16px 16px 0 0;padding:20px 28px;text-align:right;color:#ffffff;font-size:15px;"><b>יהושע כהן</b> <span style="color:#5CE1E6;">· אסטרטגיה וליווי לעמותות</span></td></tr>
<tr><td style="padding:28px 28px 12px;text-align:right;">${paras}</td></tr>
<tr><td style="padding:0 28px 26px;text-align:right;font-size:13px;color:#64748b;line-height:1.6;border-top:1px solid #eef2f7;padding-top:16px;">
הפגישה שלך: ${esc(dayName(b.start))}, ${esc(dateLabel(b.start))} בשעה ${esc(hhmm(b.start))}, ${b.duration} דקות.${b.meetLink ? ` <a href="${esc(b.meetLink)}" style="color:#007f91;">הקישור לפגישה</a>.` : ''}<br>
צריך להזיז או לבטל? <a href="${esc(manageUrl(b, s))}" style="color:#007f91;">לחצו כאן</a>.${pixel ? `<img src="${esc(pixel)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;">` : ''}</td></tr>
</table></td></tr></table></body></html>`;
}

// ── Owner notices ───────────────────────────────────────────────────────────

async function tellOwner(title: string, intro: string, rows: [string, string][], href: string) {
  const settings = await getAlertSettings();
  if (!settings.email) return;
  const base = await ownerAppUrl();
  const body = ownerEmailSection('פרטים', rows.map(([k, v]) => `<tr><td style="padding:9px 0;border-bottom:1px solid #e2e8f0;text-align:right;font-size:14px;"><span style="color:#64748b;">${esc(k)}:</span> <b>${esc(v)}</b></td></tr>`).join(''));
  await sendEmail(settings.email, title, ownerEmailFrame(title, intro, body, { href: `${base}${href}`, label: 'לרשימת הפגישות' }), [], { fromName: OWNER_SENDER_NAME, logAs: 'התראה אליך' });
}
const ownerRows = (b: ConsultBooking): [string, string][] => [['עמותה', b.org], ['שם', b.role ? `${b.name}, ${b.role}` : b.name], ...(b.about ? [['רקע', b.about] as [string, string]] : []), ['מועד', `${dayName(b.start)} ${dateLabel(b.start)} ${hhmm(b.start)}`], ['טלפון', b.phone], ['מייל', b.email]];

// ── Booking, moving, canceling ──────────────────────────────────────────────

export class ConsultError extends Error { constructor(public code: string) { super(code); } }

export interface BookingInput { name: string; phone: string; email: string; org: string; role?: string | null; about?: string | null; start: Date; source?: string | null; visitorId?: string | null }

export async function bookConsult(input: BookingInput, now = new Date()) {
  const s = await getConsultSettings();
  const places = await placesLeft();
  if (!places.open) throw new ConsultError('full');
  const { slots } = await freeSlots(now, { fresh: true });
  if (!slots.some((t) => t.getTime() === input.start.getTime())) throw new ConsultError('slot-taken');

  // One lead per person: the same email or phone joins the existing lead.
  const digits = phoneDigits(input.phone);
  const leads = await prisma.lead.findMany({ where: { OR: [{ email: { equals: input.email, mode: 'insensitive' } }, { phone: { not: null } }] }, select: { id: true, email: true, phone: true, company: true } });
  let lead = leads.find((l) => (l.email && l.email.toLowerCase() === input.email.toLowerCase()) || (l.phone && phoneDigits(l.phone) === digits));
  if (!lead) {
    lead = await prisma.lead.create({ data: { fullName: input.name, email: input.email, phone: input.phone, company: input.org, source: input.source || 'פגישת הקפצה', stage: 'WARM' } });
  } else {
    await prisma.lead.update({ where: { id: lead.id }, data: { phone: lead.phone || input.phone, company: lead.company || input.org, stage: 'WARM' } });
  }

  const created = await prisma.$transaction(async (tx) => {
    // Re-check inside the transaction so two people can't take the last place or the same time.
    const taken = await tx.consultBooking.count({ where: { status: { not: 'CANCELED' } } });
    if (s.maxMeetings > 0 && taken >= s.maxMeetings) throw new ConsultError('full');
    const clash = await tx.consultBooking.findFirst({ where: { status: { in: ACTIVE }, start: input.start } });
    if (clash) throw new ConsultError('slot-taken');
    return tx.consultBooking.create({ data: { leadId: lead!.id, name: input.name, phone: input.phone, email: input.email, org: input.org, role: input.role || null, about: input.about || null, start: input.start, duration: s.duration, source: input.source || null, visitorId: input.visitorId || null } });
  });
  slotCache = null;

  const ev = await createEvent({ ...created }, s.meetingLink);
  const booking = await prisma.consultBooking.update({ where: { id: created.id }, data: { googleEventId: ev.eventId, meetLink: ev.meetLink } });
  await logToCard(booking, 'פגישת הקפצה נקבעה', `${dayName(booking.start)} ${dateLabel(booking.start)} בשעה ${hhmm(booking.start)} · ${booking.duration} דקות · ${booking.org}${booking.role ? ` · ${booking.name}, ${booking.role}` : ''}${booking.about ? `
רקע: ${booking.about}` : ''}${ev.eventId ? ' · נוסף ליומן גוגל' : ' · לא נוסף ליומן גוגל (היומן לא מחובר)'}`);
  await tellOwner(`נקבעה פגישת הקפצה: ${booking.org}`, `${booking.name} קבע/ה פגישה.`, ownerRows(booking), '/consults').catch((e) => console.error('[CONSULT] owner email failed:', e?.message || e));
  // The warm-up email goes out at once when the meeting is less than 50 hours away.
  await runSequence(booking, now);
  return prisma.consultBooking.findUniqueOrThrow({ where: { id: booking.id } });
}

export async function rescheduleConsult(token: string, start: Date, now = new Date()) {
  const b = await prisma.consultBooking.findUnique({ where: { token } });
  if (!b || !ACTIVE.includes(b.status)) throw new ConsultError('not-found');
  const s = await getConsultSettings();
  const { slots } = await freeSlots(now, { fresh: true, ignoreBookingId: b.id });
  if (!slots.some((t) => t.getTime() === start.getTime())) throw new ConsultError('slot-taken');
  const old = b.start;
  // The sequence starts over for the new time; the warm-up email is not sent twice.
  const moved = await prisma.consultBooking.update({ where: { id: b.id }, data: { start, status: 'BOOKED', confirmSentAt: null, finalSentAt: null, noReplyAt: null, confirmedAt: null, rescheduledAt: now } });
  slotCache = null;
  const cal = await calendarApi();
  if (cal && b.googleEventId) {
    await cal.events.patch({ calendarId: 'primary', eventId: b.googleEventId, sendUpdates: 'all', requestBody: { start: { dateTime: start.toISOString(), timeZone: TZ }, end: { dateTime: new Date(start.getTime() + b.duration * MIN).toISOString(), timeZone: TZ } } })
      .catch((e: any) => console.error('[CONSULT] Google move failed:', e?.message || e));
  }
  await logToCard(moved, 'פגישת הקפצה הוזזה', `מ${dayName(old)} ${dateLabel(old)} ${hhmm(old)} ל${dayName(start)} ${dateLabel(start)} ${hhmm(start)}. רצף התזכורות חושב מחדש.`);
  await tellOwner(`פגישת הקפצה הוזזה: ${moved.org}`, `${moved.name} בחר/ה מועד חדש.`, ownerRows(moved), '/consults').catch(() => {});
  await runSequence(moved, now);
  return prisma.consultBooking.findUniqueOrThrow({ where: { id: b.id } });
}

export async function cancelConsult(where: { token?: string; id?: string }, by: 'client' | 'owner' | 'google', now = new Date()) {
  const b = where.token ? await prisma.consultBooking.findUnique({ where: { token: where.token } }) : await prisma.consultBooking.findUnique({ where: { id: where.id! } });
  if (!b || !ACTIVE.includes(b.status)) throw new ConsultError('not-found');
  // Canceled = no further reminders (the sequence only runs on active bookings) and the place returns to the counter.
  const canceled = await prisma.consultBooking.update({ where: { id: b.id }, data: { status: 'CANCELED', canceledAt: now } });
  slotCache = null;
  if (by !== 'google' && b.googleEventId) {
    const cal = await calendarApi();
    await cal?.events.delete({ calendarId: 'primary', eventId: b.googleEventId, sendUpdates: 'all' }).catch((e: any) => console.error('[CONSULT] Google delete failed:', e?.message || e));
  }
  const who = by === 'client' ? 'בוטלה על ידי הפונה' : by === 'owner' ? 'בוטלה מהמערכת' : 'האירוע נמחק מיומן גוגל';
  await logToCard(canceled, 'פגישת הקפצה בוטלה', `${who}. התזכורות שנותרו בוטלו והמועד התפנה.`);
  if (by !== 'owner') await tellOwner(`פגישת הקפצה בוטלה: ${b.org}`, `${who}. המועד התפנה.`, ownerRows(b), '/consults').catch(() => {});
  return canceled;
}

// ── The reminder sequence ───────────────────────────────────────────────────

// Booked (or moved) less than 24 hours ahead: they just chose this time, so no warm-up and no
// confirmation request, only the 2-hour reminder.
export const isLastMinute = (b: Pick<ConsultBooking, 'start' | 'createdAt' | 'rescheduledAt'>) => b.start.getTime() - (b.rescheduledAt || b.createdAt).getTime() < 24 * HOUR;

export const plan = (b: Pick<ConsultBooking, 'start' | 'createdAt' | 'rescheduledAt'>) => ({
  lastMinute: isLastMinute(b),
  warm: beforeRest(new Date(b.start.getTime() - 50 * HOUR)),
  confirm: beforeRest(new Date(b.start.getTime() - 24 * HOUR)),
  noReply: new Date(b.start.getTime() - 4 * HOUR),
  final: beforeRest(new Date(b.start.getTime() - 2 * HOUR)),
});

export const STEP_OF = { warmSentAt: 'warm', confirmSentAt: 'confirm', finalSentAt: 'final' } as const;
export const STEP_LABEL: Record<string, string> = { warm: 'מייל החימום', confirm: 'מייל בקשת אישור ההגעה', final: 'מייל התזכורת' };

// An email was opened: kept the first time, and written on the lead's card.
export async function markOpened(id: string, step: string, now = new Date()) {
  const field = step === 'warm' ? 'warmOpenedAt' : step === 'confirm' ? 'confirmOpenedAt' : step === 'final' ? 'finalOpenedAt' : null;
  if (!field) return;
  const { count } = await prisma.consultBooking.updateMany({ where: { id, [field]: null }, data: { [field]: now } });
  if (!count) return;
  const b = await prisma.consultBooking.findUnique({ where: { id } });
  if (b) await logToCard(b, `פתח/ה את ${STEP_LABEL[step]}`, `נפתח ב${dayName(now)} ${dateLabel(now)} בשעה ${hhmm(now)}.`);
}

// They opened the page to move or cancel the meeting (from the link in an email).
export async function markManageViewed(b: ConsultBooking, now = new Date()) {
  const { count } = await prisma.consultBooking.updateMany({ where: { id: b.id, manageViewedAt: null }, data: { manageViewedAt: now } });
  if (count) await logToCard(b, 'נכנס/ה לדף שינוי המועד', `ב${dayName(now)} ${dateLabel(now)} בשעה ${hhmm(now)}.`);
}

// What the owner needs to know about someone who did not confirm: did they see the emails at all?
export function seenSummary(b: Pick<ConsultBooking, 'warmOpenedAt' | 'confirmOpenedAt' | 'finalOpenedAt' | 'manageViewedAt'>) {
  if (b.manageViewedAt) return 'פתח/ה את המייל ונכנס/ה לדף שינוי המועד, ולא אישר/ה';
  if (b.confirmOpenedAt) return `פתח/ה את מייל בקשת האישור (${hhmm(b.confirmOpenedAt)}) ולא לחץ/ה על אישור`;
  if (b.warmOpenedAt || b.finalOpenedAt) return 'פתח/ה מייל קודם, אבל את מייל בקשת האישור לא פתח/ה';
  return 'לא נראה שפתח/ה את המיילים (ייתכן שלא ראה/תה אותם)';
}

// Every reminder goes by email (no text messages).
async function sendEmailStep(b: ConsultBooking, field: 'warmSentAt' | 'confirmSentAt' | 'finalSentAt', label: string, subjectT: string, bodyT: string, s: ConsultSettings, now: Date, button?: { href: string; label: string }) {
  // Claim the step first so two ticks never send it twice.
  const { count } = await prisma.consultBooking.updateMany({ where: { id: b.id, [field]: null }, data: { [field]: now } });
  if (!count) return;
  const subject = fillText(subjectT, b, s, now);
  const body = fillText(bodyT, b, s, now);
  try {
    const pixel = `${await getBaseUrl()}/api/t/cb/${b.id}/${STEP_OF[field]}.gif`;
    await sendEmail(b.email, subject, emailHtml(fillText(bodyT, b, s, now, true), b, s, button, pixel), [], { fromName: 'יהושע כהן', logAs: 'פגישת הקפצה', logGroup: `consult:${field}`, idempotencyKey: `consult-${field}-${b.id}-${b.start.getTime()}` });
    await logToCard(b, `${label} נשלח`, `אל ${b.email}\nנושא: ${subject}\n\n${body}`);
  } catch (e: any) {
    // Not sent: free the step so the next tick tries again.
    await prisma.consultBooking.update({ where: { id: b.id }, data: { [field]: null } });
    console.error(`[CONSULT] ${field} email failed:`, e?.message || e);
  }
}

export async function runSequence(b: ConsultBooking, now = new Date()) {
  if (!ACTIVE.includes(b.status) || b.start.getTime() <= now.getTime()) return;
  const s = await getConsultSettings();
  const p = plan(b);
  const quiet = isQuietTime(now);
  const left = b.start.getTime() - now.getTime();
  const lastMinute = p.lastMinute;

  // ① 50 hours before: the warm-up email (at once if booked later than that).
  if (!b.warmSentAt && !lastMinute && now >= p.warm && !quiet) {
    // Booked again after canceling (or a second meeting): the warm-up is not sent twice, only the reminders.
    const earlier = await prisma.consultBooking.findFirst({ where: { leadId: b.leadId, id: { not: b.id }, warmSentAt: { not: null } }, orderBy: { warmSentAt: 'desc' } });
    if (earlier) {
      const { count } = await prisma.consultBooking.updateMany({ where: { id: b.id, warmSentAt: null }, data: { warmSentAt: earlier.warmSentAt } });
      if (count) await logToCard(b, 'מייל חימום לא נשלח שוב', `כבר נשלח בפגישה הקודמת (${dateLabel(earlier.warmSentAt!)}). יישלחו רק התזכורות.`);
    } else {
      await sendEmailStep(b, 'warmSentAt', 'מייל חימום', s.warmSubject, s.warmBody, s, now);
    }
  }

  // ② 24 hours before: an email asking to confirm, with a button. Not sent if the meeting is already under 4 hours away.
  if (!b.confirmSentAt && !lastMinute && b.status !== 'CONFIRMED' && now >= p.confirm && left > 4 * HOUR && !quiet) {
    await sendEmailStep(b, 'confirmSentAt', 'מייל בקשת אישור הגעה', s.confirmSubject, s.confirmText, s, now, { href: confirmUrl(b, s), label: 'מגיע/ה, מאשר/ת' });
  }

  // No reply by 4 hours before → "לא אישר" and the owner hears about it.
  const fresh = await prisma.consultBooking.findUniqueOrThrow({ where: { id: b.id } });
  if (fresh.status === 'BOOKED' && fresh.confirmSentAt && !fresh.noReplyAt && now >= p.noReply) {
    const { count } = await prisma.consultBooking.updateMany({ where: { id: b.id, status: 'BOOKED', noReplyAt: null }, data: { status: 'NOT_CONFIRMED', noReplyAt: now } });
    if (count) {
      await logToCard(fresh, 'לא אישר הגעה', 'לא התקבלה תשובה עד 4 שעות לפני הפגישה. הסטטוס עודכן ל"לא אישר".');
      await tellOwner(`לא אישר הגעה: ${fresh.org}`, `${fresh.name} לא השיב/ה לבקשת האישור: ${seenSummary(fresh)}. כדאי להתקשר.`, ownerRows(fresh), '/consults').catch(() => {});
    }
  }

  // ③ 2 hours before: the last reminder email.
  if (!fresh.finalSentAt && now >= p.final && !quiet) {
    await sendEmailStep(fresh, 'finalSentAt', 'מייל תזכורת שעתיים לפני', s.finalSubject, s.finalText, s, now, fresh.meetLink ? { href: fresh.meetLink, label: 'לכניסה לפגישה' } : undefined);
  }
}

// The "מגיע/ה" button in the confirmation email.
export async function confirmByToken(token: string, now = new Date()) {
  const b = await prisma.consultBooking.findUnique({ where: { token } });
  if (!b || !ACTIVE.includes(b.status) || b.start.getTime() <= now.getTime()) throw new ConsultError('not-found');
  if (b.status === 'CONFIRMED') return b;
  const confirmed = await prisma.consultBooking.update({ where: { id: b.id }, data: { status: 'CONFIRMED', confirmedAt: now } });
  await logToCard(confirmed, 'אישר הגעה', 'לחץ/ה על כפתור האישור במייל.');
  // The owner hears at once: some confirm only an hour (or less) before.
  await tellOwner(`אישר/ה הגעה: ${confirmed.org}`, `${confirmed.name} אישר/ה שמגיע/ה לפגישה ${relativeDay(confirmed.start, now)} ב-${hhmm(confirmed.start)}.`, ownerRows(confirmed), '/consults').catch((e) => console.error('[CONSULT] owner confirm email failed:', e?.message || e));
  return confirmed;
}

// Meetings deleted or moved by hand in Google Calendar follow here too.
let lastGoogleSync = 0;
async function syncFromGoogle(now: Date) {
  if (Date.now() - lastGoogleSync < 5 * MIN) return;
  lastGoogleSync = Date.now();
  const cal = await calendarApi();
  if (!cal) return;
  const upcoming = await prisma.consultBooking.findMany({ where: { status: { in: ACTIVE }, start: { gt: now }, googleEventId: { not: null } } });
  for (const b of upcoming) {
    try {
      const ev = await cal.events.get({ calendarId: 'primary', eventId: b.googleEventId! });
      if (ev.data.status === 'cancelled') { await cancelConsult({ id: b.id }, 'google', now); continue; }
      const start = ev.data.start?.dateTime ? new Date(ev.data.start.dateTime) : null;
      if (start && start.getTime() !== b.start.getTime()) {
        const moved = await prisma.consultBooking.update({ where: { id: b.id }, data: { start, status: 'BOOKED', confirmSentAt: null, finalSentAt: null, noReplyAt: null, confirmedAt: null, rescheduledAt: now } });
        await logToCard(moved, 'פגישת הקפצה הוזזה ביומן גוגל', `למועד ${dayName(start)} ${dateLabel(start)} ${hhmm(start)}. רצף התזכורות חושב מחדש.`);
      }
    } catch (e: any) {
      if (e?.code === 404 || e?.response?.status === 404 || e?.response?.status === 410) await cancelConsult({ id: b.id }, 'google', now).catch(() => {});
    }
  }
}

let ticking = false;
export async function consultTick(now = new Date()) {
  if (ticking) return;
  ticking = true;
  try {
    await syncFromGoogle(now).catch((e) => console.error('[CONSULT] Google sync failed:', e?.message || e));
    const due = await prisma.consultBooking.findMany({ where: { status: { in: ACTIVE }, start: { gt: now, lte: new Date(now.getTime() + 51 * HOUR) } } });
    for (const b of due) await runSequence(b, now).catch((e) => console.error('[CONSULT] sequence failed:', b.id, e?.message || e));
    // Past meetings that were held stop counting as upcoming.
    await prisma.consultBooking.updateMany({ where: { status: { in: ['BOOKED', 'CONFIRMED'] }, start: { lt: new Date(now.getTime() - 2 * HOUR) } }, data: { status: 'DONE' } });
  } finally {
    ticking = false;
  }
}

// For the owner's alerts: new bookings (last 2 days) and people who didn't confirm.
export async function consultAlerts(now = new Date()) {
  const out: { key: string; severity: 'critical' | 'warning' | 'info'; title: string; detail: string; whatsapp?: string }[] = [];
  const fresh = await prisma.consultBooking.findMany({ where: { status: { in: ['BOOKED', 'CONFIRMED'] }, createdAt: { gte: new Date(now.getTime() - 2 * DAY) }, start: { gt: now } }, orderBy: { createdAt: 'desc' } });
  for (const b of fresh) out.push({ key: `consult-new:${b.id}`, severity: 'info', title: `נקבעה פגישת הקפצה · ${b.org}`, detail: `${b.name}, ${dayName(b.start)} ${dateLabel(b.start)} ב-${hhmm(b.start)} · ${b.phone}` });
  const upcoming = await prisma.consultBooking.findMany({ where: { status: 'NOT_CONFIRMED', start: { gt: now } } });
  for (const b of upcoming) {
    if (b.status === 'NOT_CONFIRMED') out.push({ key: `consult-noreply:${b.id}:${b.start.getTime()}`, severity: 'critical', title: `לא אישר הגעה · ${b.org}`, detail: `${b.name}, ${dayName(b.start)} ${hhmm(b.start)} · ${b.phone} · ${seenSummary(b)}`, whatsapp: whatsappLink(b.phone, `שלום ${b.name.split(/\s+/)[0]}, רק מוודא שאנחנו נפגשים ${relativeDay(b.start, now)} ב-${hhmm(b.start)}. מגיעים?`) });
  }
  return out;
}


// A sample of the three emails, sent to the owner, with made-up details (texts as given, or as saved).
export async function sendPreviewEmails(to: string, texts: Partial<ConsultSettings> = {}, now = new Date()) {
  const saved = await getConsultSettings();
  const s: ConsultSettings = { ...saved };
  for (const k of ['warmSubject', 'warmBody', 'confirmSubject', 'confirmText', 'finalSubject', 'finalText'] as const) {
    if (typeof texts[k] === 'string' && texts[k]!.trim()) s[k] = clean(texts[k], 10000);
  }
  // A weekday two or more days ahead, at 10:00 Israel time.
  let start = new Date(now.getTime() + 2 * DAY);
  for (let i = 0; i < 7; i++) {
    const day = new Date(now.getTime() + (2 + i) * DAY);
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(day);
    const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
    if (weekday <= 4) {
      start = new Date(`${key}T08:00:00Z`);
      if (hhmm(start) !== '10:00') start = new Date(start.getTime() - HOUR);
      break;
    }
  }
  const sample = {
    id: 'preview', leadId: '', name: 'ישראל ישראלי', phone: '050-0000000', email: to, org: 'עמותת דוגמה', role: 'מנהל', about: null,
    start, duration: s.duration, status: 'BOOKED', token: 'preview', googleEventId: null, meetLink: s.meetingLink || 'https://meet.google.com/', source: null, visitorId: null,
    warmSentAt: null, confirmSentAt: null, finalSentAt: null, noReplyAt: null, confirmedAt: null, canceledAt: null, rescheduledAt: null,
    warmOpenedAt: null, confirmOpenedAt: null, finalOpenedAt: null, manageViewedAt: null, createdAt: now, updatedAt: now,
  } as ConsultBooking;
  // Each email as it reads on the day it goes out ({מתי} = "מחר" for the confirmation, "היום" for the reminder).
  const steps: [string, string, string, Date, { href: string; label: string } | undefined][] = [
    ['① מייל חימום', s.warmSubject, s.warmBody, new Date(start.getTime() - 50 * HOUR), undefined],
    ['② בקשת אישור הגעה', s.confirmSubject, s.confirmText, new Date(start.getTime() - 24 * HOUR), { href: confirmUrl(sample, s), label: 'מגיע/ה, מאשר/ת' }],
    ['③ תזכורת שעתיים לפני', s.finalSubject, s.finalText, new Date(start.getTime() - 2 * HOUR), sample.meetLink ? { href: sample.meetLink, label: 'לכניסה לפגישה' } : undefined],
  ];
  for (const [label, subjectT, bodyT, at, button] of steps) {
    await sendEmail(to, `[דוגמה · ${label}] ${fillText(subjectT, sample, s, at)}`, emailHtml(fillText(bodyT, sample, s, at, true), sample, s, button), [], { fromName: 'יהושע כהן', logAs: 'דוגמה של מייל פגישת הקפצה' });
  }
  return steps.length;
}
