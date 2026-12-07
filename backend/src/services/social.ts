// Social networks: a log of what went up (WhatsApp status, LinkedIn) and a 30-day content plan.
// Nothing is posted from here: WhatsApp has no way to post a status for you, and LinkedIn allows it
// only to approved apps. The owner posts, and marks it here.
import { prisma } from '../lib/prisma';

const TZ = 'Asia/Jerusalem';
export const israelDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// WhatsApp every weekday (Sunday to Thursday), LinkedIn on Sunday, Tuesday and Thursday.
export const PLAN_DAYS: Record<'WHATSAPP' | 'LINKEDIN', number[]> = { WHATSAPP: [0, 1, 2, 3, 4], LINKEDIN: [0, 2, 4] };

// Empty places for 30 days from `start`; a day that already has a place for that network is left as is.
export async function buildPlan(start: string, days = 30) {
  const end = addDays(start, days - 1);
  const existing = await prisma.socialPost.findMany({ where: { day: { gte: start, lte: end } }, select: { day: true, platform: true } });
  const has = new Set(existing.map((e) => `${e.day}|${e.platform}`));
  const data: { platform: 'WHATSAPP' | 'LINKEDIN'; day: string; planned: boolean }[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(start, i);
    for (const platform of ['WHATSAPP', 'LINKEDIN'] as const) {
      if (PLAN_DAYS[platform].includes(weekday(day)) && !has.has(`${day}|${platform}`)) data.push({ platform, day, planned: true });
    }
  }
  if (data.length) await prisma.socialPost.createMany({ data });
  return { created: data.length, start, end };
}

// For the morning email: what is planned for today and not marked as up yet.
export async function todaysPosts(now = new Date()) {
  return prisma.socialPost.findMany({ where: { day: israelDay(now), posted: false }, orderBy: [{ platform: 'desc' }, { createdAt: 'asc' }] });
}
