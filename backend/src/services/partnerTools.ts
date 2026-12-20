// The partnerships, for the WhatsApp assistant: "דיברתי עם דני רואה החשבון, הוא מוכן להפנות...",
// "את מי אני צריך לפנות השבוע?", "סיכמתי עם מירב שאני מפרסם אותה בסטטוס".
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import type { HostTool } from '../assistant';
import { fromIsraelLocal } from '../assistant/time';
import { DAY_RE, israelDay } from './social';
import { DEAL_KINDS, STAGES, STAGE_HE, logActivity, partnersOverview, pitchFor, type Stage } from './partners';

const dayToDate = (day?: string | null) => (day && DAY_RE.test(day) ? fromIsraelLocal(`${day}T09:00`) : day === null ? null : undefined);
const show = (p: any) => ({
  id: p.id,
  name: p.name,
  org: p.org,
  role: p.role,
  category: p.category?.name ?? null,
  stage: STAGE_HE[p.stage as Stage],
  hot: p.hot,
  phone: p.phone,
  nextStep: p.nextStep,
  nextDay: p.nextDate ? israelDay(p.nextDate) : null,
  lastContactDay: p.lastContactAt ? israelDay(p.lastContactAt) : null,
});

export const partnerTools: HostTool[] = [
  {
    name: 'partner_find',
    kind: 'read',
    description:
      'Find people in his partnerships list (שיתופי פעולה: accountants, lawyers, funds, course owners... who meet nonprofit managers) by name, organization or field, with what was said lately and what was agreed. Use it first whenever he talks about a partner.',
    input: { query: z.string().describe('Name, organization or field as he wrote it') },
    run: async ({ query }) => {
      const q = String(query).trim();
      const list = await prisma.partner.findMany({
        where: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { org: { contains: q, mode: 'insensitive' } }, { role: { contains: q, mode: 'insensitive' } }, { category: { name: { contains: q, mode: 'insensitive' } } }] },
        take: 8,
        include: {
          category: { select: { name: true } },
          activities: { orderBy: { at: 'desc' }, take: 3, select: { at: true, kind: true, text: true } },
          deals: { where: { done: false }, select: { id: true, side: true, kind: true, text: true, amount: true } },
        },
      });
      return list.map((p) => ({ ...show(p), lately: p.activities.map((a) => ({ day: israelDay(a.at), kind: a.kind, text: a.text.slice(0, 300) })), openDeals: p.deals }));
    },
  },
  {
    name: 'partner_followups',
    kind: 'read',
    description:
      'What to do in his partnerships now: who to get back to (by the next-step date), live partnerships he has not talked to in a while, people he marked as important and has not contacted, open promises (his and theirs) and money each way. Use it for "את מי לפנות", "מה עם שיתופי הפעולה".',
    input: {},
    run: async () => {
      const o = await partnersOverview();
      return {
        byStage: Object.fromEntries(Object.entries(o.stages).map(([k, v]) => [STAGE_HE[k as Stage], v])),
        getBackTo: o.due.map(show),
        quietFor30Days: o.quiet.map(show),
        importantNotContacted: o.hotNotContacted.map(show),
        myPromises: o.myPromises.map((d) => ({ id: d.id, partner: d.partner.name, kind: d.kind, text: d.text, amount: d.amount, dueDay: d.dueDate ? israelDay(d.dueDate) : null })),
        theirPromises: o.theirPromises.map((d) => ({ id: d.id, partner: d.partner.name, kind: d.kind, text: d.text, amount: d.amount, dueDay: d.dueDate ? israelDay(d.dueDate) : null })),
        money: o.money,
      };
    },
  },
  {
    name: 'partner_add',
    kind: 'act',
    description: 'Add a person to his partnerships list. Check with partner_find first that he is not there already.',
    input: {
      name: z.string().min(1),
      org: z.string().optional(),
      role: z.string().optional().describe('What he does, e.g. רואה חשבון לעמותות'),
      category: z.string().optional().describe('The field, as close as possible to one of his categories'),
      phone: z.string().optional(),
      email: z.string().optional(),
      notes: z.string().optional(),
      hot: z.boolean().optional().describe('He marked this person as important to reach'),
    },
    run: async ({ name, org, role, category, phone, email, notes, hot }) => {
      let categoryId: string | null = null;
      if (category) {
        const c = await prisma.partnerCategory.findFirst({ where: { name: { contains: String(category).split(/\s+/)[0], mode: 'insensitive' } } });
        categoryId = c?.id ?? null;
      }
      const p = await prisma.partner.create({ data: { name, org, role, phone, email, notes, hot: !!hot, categoryId }, include: { category: true } });
      return { added: true, partner: show(p), link: `/partners/${p.id}`, categoryMatched: !category || !!categoryId };
    },
  },
  {
    name: 'partner_log',
    kind: 'act',
    description:
      'Write down a conversation or contact with a partner ("דיברתי עם...", "שלחתי לו", "נפגשנו"), what he said, and optionally the next step with its day and a new stage. ' +
      `Stages: ${STAGES.map((s) => `${s}=${STAGE_HE[s]}`).join(', ')}. A first contact moves "ברשימה שלי" to "פניתי" by itself. Anything agreed goes to partner_deal as well.`,
    input: {
      partnerId: z.string(),
      kind: z.enum(['CALL', 'MEETING', 'WHATSAPP', 'EMAIL', 'NOTE']).default('CALL'),
      text: z.string().min(1).describe('What was said, in his words, in Hebrew'),
      day: z.string().optional().describe('YYYY-MM-DD if it was not today'),
      nextStep: z.string().optional(),
      nextDay: z.string().optional().describe('YYYY-MM-DD for the next step'),
      stage: z.enum(STAGES).optional(),
    },
    run: async ({ partnerId, kind, text, day, nextStep, nextDay, stage }) => {
      const at = day && DAY_RE.test(day) && day !== israelDay(new Date()) ? fromIsraelLocal(`${day}T12:00`) : undefined;
      const a = await logActivity(partnerId, { kind, text, at, nextStep, nextDate: dayToDate(nextDay), stage });
      if (!a) return { error: 'לא נמצא' };
      const p = await prisma.partner.findUnique({ where: { id: partnerId }, include: { category: true } });
      return { saved: true, partner: show(p) };
    },
  },
  {
    name: 'partner_deal',
    kind: 'act',
    description:
      'Record something agreed with a partner: side ME = what he (the owner) does for the partner, THEM = what the partner does for him. ' +
      'kind PAYMENT with an amount: ME = money he owes the partner (e.g. a referral fee), THEM = money owed to him. PROMOTION = publishing the other (e.g. "אני אפרסם אותו בסטטוס"). REFERRAL = sending clients. ' +
      'To mark an open deal as done (paid, published), pass dealId and done=true.',
    input: {
      partnerId: z.string(),
      dealId: z.string().optional(),
      side: z.enum(['ME', 'THEM']).optional(),
      kind: z.enum(DEAL_KINDS).optional(),
      text: z.string().optional(),
      amount: z.number().optional(),
      dueDay: z.string().optional(),
      done: z.boolean().optional(),
    },
    run: async ({ partnerId, dealId, side, kind, text, amount, dueDay, done }) => {
      if (dealId) {
        const r = await prisma.partnerDeal.updateMany({
          where: { id: dealId, partnerId },
          data: { ...(text ? { text } : {}), ...(amount !== undefined ? { amount } : {}), ...(dueDay ? { dueDate: dayToDate(dueDay) } : {}), ...(done !== undefined ? { done, doneAt: done ? new Date() : null } : {}) },
        });
        return r.count ? { updated: true } : { error: 'לא נמצא' };
      }
      if (!text) return { error: 'מה סוכם?' };
      const p = await prisma.partner.findUnique({ where: { id: partnerId } });
      if (!p) return { error: 'לא נמצא' };
      const d = await prisma.partnerDeal.create({ data: { partnerId, side: side || 'ME', kind: kind || 'OTHER', text, amount: amount ?? null, dueDate: dayToDate(dueDay) ?? null } });
      if (['TARGET', 'CONTACTED', 'TALKING'].includes(p.stage)) await prisma.partner.update({ where: { id: p.id }, data: { stage: 'AGREED' } });
      return { saved: true, dealId: d.id, link: `/partners/${p.id}` };
    },
  },
  {
    name: 'partner_pitch',
    kind: 'read',
    description: 'The opening message for approaching a partner (from his template for that field), so he can copy and send it. Offer to adjust it to what he knows about the person.',
    input: { partnerId: z.string() },
    run: async ({ partnerId }) => {
      const p = await prisma.partner.findUnique({ where: { id: partnerId }, include: { category: true } });
      return p ? { to: p.name, phone: p.phone, message: pitchFor(p.category?.pitch, p.name) } : { error: 'לא נמצא' };
    },
  },
];
