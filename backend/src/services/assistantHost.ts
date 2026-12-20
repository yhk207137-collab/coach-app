// What the WhatsApp assistant may do inside the business app. Each tool is a plain in-process
// function over the app's own data (see src/assistant/host.ts for the contract).
// Read tools only read. Act tools change the app's own records and reach no one outside it.
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { israelDay, DAY_RE } from './social';
import type { HostTool } from '../assistant';
import type { HostTask, TaskStore } from '../assistant/host';
import { google } from 'googleapis';
import { addToGoogleCalendar, getAuthorizedClient } from './calendar';
import { sendMeetingConfirmation } from './email';
import { billNewMeeting } from './meetingBilling';
import { fromIsraelLocal, toIsraelLocal } from '../assistant/time';
import { socialFileTools } from './socialFiles';
import { partnerTools } from './partnerTools';

const TZ = 'Asia/Jerusalem';
const when = (d: Date) => d.toLocaleString('he-IL', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const DAY = 86_400_000;

async function findClients(query: string) {
  const q = query.trim();
  const digits = q.replace(/\D/g, '');
  const local = digits.startsWith('972') ? '0' + digits.slice(3) : digits;
  return prisma.client.findMany({
    where: {
      OR: [
        { fullName: { contains: q, mode: 'insensitive' } },
        { businessName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        ...(local.length >= 3 ? [{ phone: { contains: local } }] : []),
      ],
    },
    select: { id: true, fullName: true, businessName: true, phone: true, email: true, status: true },
    orderBy: { updatedAt: 'desc' },
    take: 8,
  });
}

async function clientStatus(clientId: string) {
  const now = new Date();
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    include: {
      meetings: { orderBy: { date: 'desc' }, take: 12, include: { summary: { select: { id: true, freeText: true, conclusions: true, decisions: true } } } },
      tasks: { where: { status: { not: 'COMPLETED' } }, orderBy: { dueDate: 'asc' }, take: 10 },
      payments: { include: { history: { orderBy: { date: 'desc' }, take: 3 } } },
      projects: { where: { status: { notIn: ['COMPLETED', 'CANCELLED'] } }, select: { name: true, status: true } },
      questionnaires: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, createdAt: true } },
    },
  });
  if (!c) return { error: 'לא נמצא לקוח כזה' };
  const upcoming = c.meetings.filter((m) => m.date > now).sort((a, b) => +a.date - +b.date);
  const past = c.meetings.filter((m) => m.date <= now);
  const pay = c.payments[0];
  return {
    client: { id: c.id, name: c.fullName, business: c.businessName, phone: c.phone, email: c.email, status: c.status, type: c.clientType, since: israelDay(c.startDate), notes: c.notes },
    nextMeeting: upcoming[0] ? { id: upcoming[0].id, when: when(upcoming[0].date), type: upcoming[0].type } : null,
    lastMeetings: past.slice(0, 4).map((m) => ({
      id: m.id,
      when: when(m.date),
      type: m.type,
      summary: m.summary ? (m.summary.freeText || m.summary.conclusions || m.summary.decisions || 'יש סיכום').slice(0, 400) : null,
    })),
    meetingsWaitingForSummary: past.filter((m) => !m.summary && +now - +m.date < 30 * DAY).map((m) => ({ id: m.id, when: when(m.date) })),
    openTasks: c.tasks.map((t) => ({ title: t.title, due: t.dueDate ? israelDay(t.dueDate) : null, status: t.status })),
    money: pay ? { total: pay.totalAmount, paid: pay.paidAmount, owes: Math.max(0, pay.totalAmount - pay.paidAmount), lastPayments: pay.history.map((h) => ({ amount: h.amount, day: israelDay(h.date) })) } : null,
    activeProjects: c.projects,
    questionnaire: c.questionnaires[0] ? { status: c.questionnaires[0].status, sent: israelDay(c.questionnaires[0].createdAt) } : null,
    link: `/clients/${c.id}`,
  };
}

/** The meeting a summary belongs to: the one given, or the client's latest meeting that has begun. */
async function meetingFor(input: { meetingId?: string; clientId?: string }) {
  if (input.meetingId) return prisma.meeting.findUnique({ where: { id: input.meetingId }, include: { summary: true, client: { select: { fullName: true } } } });
  if (!input.clientId) return null;
  return prisma.meeting.findFirst({
    where: { clientId: input.clientId, date: { lte: new Date(Date.now() + 2 * 3600_000) } },
    orderBy: { date: 'desc' },
    include: { summary: true, client: { select: { fullName: true } } },
  });
}

// ── The owner's Google Calendar, through the system's own Google connection ──────────
// Anything in his Google Calendar also closes that time on the public "פגישת הקפצה" booking page,
// which reads Google's free/busy before it offers a time.
const LOCAL = 'Israel local time, YYYY-MM-DDTHH:mm';
const MADE_BY = 'whatsapp-assistant';

async function cal() {
  if (!process.env.GOOGLE_CLIENT_ID) return null;
  const auth = await getAuthorizedClient().catch(() => null);
  return auth ? google.calendar({ version: 'v3', auth }) : null;
}
const NOT_CONNECTED = { error: 'המערכת לא מחוברת ליומן גוגל. אפשר לחבר במערכת: יומן ← חיבור לגוגל.' };

async function eventsBetween(from: Date, to: Date) {
  const c = await cal();
  if (!c) return null;
  const r = await c.events.list({ calendarId: 'primary', timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 100 });
  return (r.data.items || [])
    .filter((e) => e.status !== 'cancelled' && e.transparency !== 'transparent')
    .map((e) => {
      const allDay = !e.start?.dateTime;
      const start = new Date(e.start?.dateTime || `${e.start?.date}T00:00:00+02:00`);
      const end = new Date(e.end?.dateTime || `${e.end?.date}T00:00:00+02:00`);
      return { id: e.id!, title: e.summary || '(ללא כותרת)', start, end, allDay, byAssistant: e.extendedProperties?.private?.by === MADE_BY };
    });
}
const showEvent = (e: { id: string; title: string; start: Date; end: Date; allDay: boolean; byAssistant: boolean }) => ({
  eventId: e.id,
  title: e.title,
  ...(e.allDay ? { allDay: true, day: israelDay(e.start) } : { start: toIsraelLocal(e.start), end: toIsraelLocal(e.end) }),
  addedByAssistant: e.byAssistant || undefined,
});

async function conflictsWith(start: Date, end: Date) {
  const list = await eventsBetween(new Date(+start - DAY), new Date(+end + DAY));
  return (list || []).filter((e) => !e.allDay && e.start < end && e.end > start).map(showEvent);
}

export const assistantHostDescription =
  'the owner’s business system (CRM) for his clients: nonprofits and businesses he guides. It holds clients, their meetings and meeting summaries, tasks, payments, and his social posts (WhatsApp status and LinkedIn) with their pictures and videos. A picture or video he sends you is usually what he put on his status: file it with social_save_file. When he asks what he uploaded on some days, find it (social_find) and send it back (social_send_files). It also holds his partnerships (שיתופי פעולה): people who meet nonprofit managers before they reach him, what was said with each and what was agreed (partner_*).';

export const assistantHostTools: HostTool[] = [
  ...socialFileTools,
  ...partnerTools,
  {
    name: 'find_client',
    kind: 'read',
    description: 'Find clients in the business system by name, organization name, email or phone. Use it first whenever the owner names a client.',
    input: { query: z.string().describe('Name, organization, email or phone, as the owner wrote it') },
    run: ({ query }) => findClients(query),
  },
  {
    name: 'client_status',
    kind: 'read',
    description:
      'Everything on one client: next meeting, last meetings with their summaries, meetings still waiting for a summary, open tasks, money owed, active projects, intro questionnaire. Use it for "מה קורה עם ...".',
    input: { clientId: z.string() },
    run: ({ clientId }) => clientStatus(clientId),
  },
  {
    name: 'upcoming_meetings',
    kind: 'read',
    description: 'Meetings with clients in the business system in the coming days (the owner’s Google Calendar may hold other events too).',
    input: { days: z.number().int().min(1).max(30).default(7) },
    run: async ({ days }) => {
      const now = new Date();
      const list = await prisma.meeting.findMany({
        where: { date: { gte: now, lte: new Date(+now + (days || 7) * DAY) } },
        orderBy: { date: 'asc' },
        take: 40,
        include: { client: { select: { id: true, fullName: true, businessName: true } } },
      });
      return list.map((m) => ({ id: m.id, when: when(m.date), minutes: m.duration, type: m.type, client: m.client.fullName, business: m.client.businessName, clientId: m.client.id }));
    },
  },
  {
    name: 'meetings_waiting_for_summary',
    kind: 'read',
    description: 'Meetings from the last 30 days that ended and have no summary yet.',
    input: {},
    run: async () => {
      const now = new Date();
      const list = await prisma.meeting.findMany({
        where: { date: { gte: new Date(+now - 30 * DAY), lte: now }, summary: null },
        orderBy: { date: 'desc' },
        take: 20,
        include: { client: { select: { id: true, fullName: true } } },
      });
      return list.map((m) => ({ meetingId: m.id, when: when(m.date), client: m.client.fullName, clientId: m.client.id }));
    },
  },
  {
    name: 'add_meeting_summary',
    kind: 'act',
    description:
      'Save the summary of a client meeting in the business system (text the owner wrote, dictated or forwarded). Give meetingId, or clientId to use that client’s latest meeting. If the meeting already has a summary, the text is added below it. Afterwards tell the owner which meeting (client, date) it was saved to.',
    input: {
      meetingId: z.string().optional(),
      clientId: z.string().optional(),
      text: z.string().min(1).describe('The summary, in the owner’s words; tidy it lightly but keep every fact'),
    },
    run: async (input) => {
      const m = await meetingFor(input);
      if (!m) return { error: 'לא נמצאה פגישה. בקש מהבעלים לציין לקוח או פגישה.' };
      if (m.summary) {
        const freeText = [m.summary.freeText, input.text].filter(Boolean).join('\n\n');
        await prisma.meetingSummary.update({ where: { id: m.summary.id }, data: { freeText } });
        return { saved: 'added_to_existing', client: m.client.fullName, meeting: when(m.date), link: `/clients/${m.clientId}` };
      }
      await prisma.meetingSummary.create({ data: { meetingId: m.id, type: 'FREE', freeText: input.text } });
      return { saved: 'new', client: m.client.fullName, meeting: when(m.date), link: `/clients/${m.clientId}` };
    },
  },
  {
    name: 'save_social_post',
    kind: 'act',
    description:
      'Record in the business system a post the owner published (he forwards the text he put on his WhatsApp status or on LinkedIn). Marks it as published. If the content plan had an empty slot for that platform and day, it fills that slot.',
    input: {
      platform: z.enum(['WHATSAPP', 'LINKEDIN']).describe('WHATSAPP = his WhatsApp status; LINKEDIN = LinkedIn'),
      text: z.string().min(1),
      day: z.string().optional().describe('YYYY-MM-DD, Israel time; default today'),
    },
    run: async ({ platform, text, day }) => {
      const d = day && DAY_RE.test(day) ? day : israelDay(new Date());
      const slot = await prisma.socialPost.findFirst({ where: { platform, day: d, posted: false }, orderBy: { createdAt: 'asc' } });
      const data = { text, posted: true, postedAt: new Date() };
      const post = slot ? await prisma.socialPost.update({ where: { id: slot.id }, data }) : await prisma.socialPost.create({ data: { platform, day: d, ...data } });
      const weekStart = israelDay(new Date(Date.now() - 6 * DAY));
      const thisWeek = await prisma.socialPost.count({ where: { posted: true, day: { gte: weekStart } } });
      return { saved: true, filledPlannedSlot: !!slot, day: d, id: post.id, postedLast7Days: thisWeek, link: '/social' };
    },
  },
  {
    name: 'calendar_events',
    kind: 'read',
    description:
      "What is in the owner's Google Calendar (the system's connection to it) for some days: use it for \"מה יש לי ביום...\", and before adding anything, to see what is free.",
    input: { from: z.string().describe('First day, YYYY-MM-DD (Israel)'), days: z.number().int().min(1).max(14).default(1) },
    run: async ({ from, days }) => {
      const start = fromIsraelLocal(`${DAY_RE.test(from) ? from : israelDay(new Date())}T00:00`);
      const list = await eventsBetween(start, new Date(+start + (days || 1) * DAY));
      return list ? list.map(showEvent) : NOT_CONNECTED;
    },
  },
  {
    name: 'calendar_block_time',
    kind: 'act',
    description:
      'Put something the owner has (a meeting, an appointment, private time) into his Google Calendar, so that time is closed: nobody can book a "פגישת הקפצה" in it. No one is invited. If it overlaps something, nothing is added and the overlap comes back: tell him and add only if he says so (force=true). For a meeting with a client in the system, use calendar_schedule_client_meeting instead.',
    input: {
      title: z.string().min(1).describe('As he would want to see it in the calendar, in Hebrew'),
      start: z.string().describe(LOCAL),
      durationMinutes: z.number().int().min(5).max(24 * 60),
      location: z.string().optional(),
      notes: z.string().optional(),
      force: z.boolean().optional().describe('Add even though it overlaps (only after he agreed)'),
    },
    run: async (input) => {
      const c = await cal();
      if (!c) return NOT_CONNECTED;
      const start = fromIsraelLocal(input.start);
      if (isNaN(+start)) return { error: 'שעה לא תקינה' };
      const end = new Date(+start + input.durationMinutes * 60_000);
      if (!input.force) {
        const overlap = await conflictsWith(start, end);
        if (overlap.length) return { added: false, overlapsWith: overlap, instruction: 'Tell the owner what it overlaps and ask whether to add it anyway.' };
      }
      const ev = await c.events.insert({
        calendarId: 'primary',
        sendUpdates: 'none',
        requestBody: {
          summary: input.title,
          location: input.location,
          description: [input.notes, 'נוסף מהוואטסאפ דרך העוזר'].filter(Boolean).join('\n\n'),
          start: { dateTime: start.toISOString(), timeZone: TZ },
          end: { dateTime: end.toISOString(), timeZone: TZ },
          extendedProperties: { private: { by: MADE_BY } },
        },
      });
      return { added: true, eventId: ev.data.id, start: toIsraelLocal(start), end: toIsraelLocal(end), closedForBooking: true, link: ev.data.htmlLink };
    },
  },
  {
    name: 'calendar_remove',
    kind: 'act',
    description: 'Remove from his Google Calendar something the assistant added (eventId from calendar_events). Frees that time for booking again. Only events marked addedByAssistant.',
    input: { eventId: z.string() },
    run: async ({ eventId }) => {
      const c = await cal();
      if (!c) return NOT_CONNECTED;
      const ev = await c.events.get({ calendarId: 'primary', eventId });
      if (ev.data.extendedProperties?.private?.by !== MADE_BY) return { error: 'את האירוע הזה העוזר לא הוסיף, אז הוא לא מוחק אותו. אפשר למחוק ביומן גוגל.' };
      await c.events.delete({ calendarId: 'primary', eventId, sendUpdates: 'none' });
      return { removed: true };
    },
  },
  {
    name: 'calendar_schedule_client_meeting',
    kind: 'needs_approval',
    description:
      "Set a meeting with a client of the system: it is saved on the client's page (meetings), put in his Google Calendar (closing the time for booking), and the client gets a Google invite and a confirmation email when they have an email. Check calendar_events first for overlaps.",
    input: {
      clientId: z.string(),
      start: z.string().describe(LOCAL),
      durationMinutes: z.number().int().min(10).max(600).default(60),
      type: z.string().default('פגישת ליווי').describe('Kind of meeting, in Hebrew, e.g. פגישת ליווי / פגישת היכרות'),
      notes: z.string().optional(),
    },
    summary: (i: any) => `קביעת פגישה (${i.type || 'פגישת ליווי'}) ב-${String(i.start).replace('T', ' ')} ל-${i.durationMinutes || 60} דקות, עם הזמנה ללקוח`,
    run: async (input) => {
      const client = await prisma.client.findUnique({ where: { id: input.clientId } });
      if (!client) return { error: 'לא נמצא לקוח כזה' };
      const date = fromIsraelLocal(input.start);
      if (isNaN(+date)) return { error: 'שעה לא תקינה' };
      const meeting = await prisma.meeting.create({
        data: { clientId: client.id, date, duration: input.durationMinutes || 60, type: input.type || 'פגישת ליווי', notes: input.notes },
      });
      let googleEventId: string | undefined;
      try {
        googleEventId = await addToGoogleCalendar(meeting, client);
        if (googleEventId) await prisma.meeting.update({ where: { id: meeting.id }, data: { googleEventId } });
      } catch (e: any) {
        console.error('[ASSISTANT] Google Calendar failed:', e?.message || e);
      }
      if (date > new Date() && client.email) {
        sendMeetingConfirmation(client.email, client.fullName, meeting).catch((e) => console.error('[EMAIL] Meeting confirmation failed:', e?.message || e));
      }
      await billNewMeeting(meeting, client).catch(() => undefined);
      return { saved: true, client: client.fullName, when: when(date), inGoogleCalendar: !!googleEventId, invited: !!client.email, link: `/clients/${client.id}` };
    },
  },
];

// ── The task list the assistant manages: the system's own Tasks (with or without a client) ──
const dueOf = (day?: string | null) => (day && DAY_RE.test(day) ? fromIsraelLocal(`${day}T09:00`) : null);
const toHostTask = (t: { id: string; title: string; dueDate: Date | null; status: string; description: string | null; client?: { fullName: string } | null }): HostTask => ({
  id: t.id,
  title: t.title,
  dueDay: t.dueDate ? israelDay(t.dueDate) : null,
  done: t.status === 'COMPLETED',
  status: t.status,
  client: t.client?.fullName ?? null,
  notes: t.description,
});
const withClient = { client: { select: { fullName: true } } } as const;

export const assistantTaskStore: TaskStore = {
  async add({ title, dueDay, clientId, notes }) {
    const t = await prisma.task.create({ data: { title, dueDate: dueOf(dueDay), clientId: clientId || null, description: notes || null }, include: withClient });
    return toHostTask(t);
  },
  async list({ includeDone, clientId }) {
    const weekAgo = new Date(Date.now() - 7 * DAY);
    const rows = await prisma.task.findMany({
      where: {
        ...(clientId ? { clientId } : {}),
        ...(includeDone ? { OR: [{ status: { not: 'COMPLETED' } }, { updatedAt: { gte: weekAgo } }] } : { status: { not: 'COMPLETED' } }),
      },
      include: withClient,
      orderBy: [{ status: 'asc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      take: 60,
    });
    return rows.map(toHostTask);
  },
  async update(id, i) {
    const data: any = {};
    if (i.title) data.title = i.title;
    if (i.dueDay !== undefined) data.dueDate = dueOf(i.dueDay);
    if (i.notes !== undefined) data.description = i.notes || null;
    if (i.status) data.status = i.status;
    const n = await prisma.task.updateMany({ where: { id }, data });
    if (!n.count) return null;
    return toHostTask((await prisma.task.findUnique({ where: { id }, include: withClient }))!);
  },
  async remove(id) {
    return (await prisma.task.deleteMany({ where: { id } })).count > 0;
  },
};

/** Moves tasks the assistant kept in its own list (before it was connected to the system) into the system's Tasks. */
export async function moveAssistantTasksIntoSystem() {
  const old = await prisma.assistantTask.findMany({ where: { done: false } });
  for (const t of old) {
    await prisma.task.create({ data: { title: t.title, dueDate: dueOf(t.dueDay) } });
    await prisma.assistantTask.delete({ where: { id: t.id } });
  }
  if (old.length) console.log(`[ASSISTANT] moved ${old.length} personal task(s) into the system's Tasks`);
}
