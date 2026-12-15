// What the WhatsApp assistant may do inside the business app. Each tool is a plain in-process
// function over the app's own data (see src/assistant/host.ts for the contract).
// Read tools only read. Act tools change the app's own records and reach no one outside it.
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { israelDay, DAY_RE } from './social';
import type { HostTool } from '../assistant';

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

export const assistantHostDescription =
  'the owner’s business system (CRM) for his clients: nonprofits and businesses he guides. It holds clients, their meetings and meeting summaries, tasks, payments, and his social posts (WhatsApp status and LinkedIn).';

export const assistantHostTools: HostTool[] = [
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
    name: 'add_client_task',
    kind: 'act',
    description: 'Add a task for a client in the business system (not the owner’s personal to-do list).',
    input: { clientId: z.string(), title: z.string().min(1), dueDay: z.string().optional().describe('YYYY-MM-DD') },
    run: async ({ clientId, title, dueDay }) => {
      const t = await prisma.task.create({ data: { clientId, title, dueDate: dueDay && DAY_RE.test(dueDay) ? new Date(`${dueDay}T09:00:00+02:00`) : null } });
      return { saved: true, id: t.id, link: `/clients/${clientId}` };
    },
  },
];
