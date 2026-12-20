// Partnerships (שיתופי פעולה): the map of where nonprofit managers are before they reach the owner,
// the people there, what was said and what was agreed. Used by the app's pages and by the WhatsApp assistant.
import { prisma } from '../lib/prisma';
import { israelDay } from './social';
import { fromIsraelLocal } from '../assistant/time';

export const STAGES = ['TARGET', 'CONTACTED', 'TALKING', 'AGREED', 'ACTIVE', 'PAUSED', 'DECLINED'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_HE: Record<Stage, string> = {
  TARGET: 'ברשימה שלי', CONTACTED: 'פניתי', TALKING: 'בשיחות', AGREED: 'סיכמנו', ACTIVE: 'שיתוף פעיל', PAUSED: 'בהמתנה', DECLINED: 'לא רלוונטי',
};
export const ACTIVITY_KINDS = ['CALL', 'MEETING', 'WHATSAPP', 'EMAIL', 'NOTE'] as const;
export const DEAL_KINDS = ['PAYMENT', 'PROMOTION', 'REFERRAL', 'EVENT', 'CONTENT', 'OTHER'] as const;
/** Stages in which a long silence means the partnership is cooling. */
const LIVE: Stage[] = ['TALKING', 'AGREED', 'ACTIVE'];
export const QUIET_DAYS = 30;

const DEFAULT_PITCH =
  'שלום {שם}, כאן יהושע כהן. אני מלווה מנהלי עמותות באסטרטגיה ובניהול. נראה לי שאנחנו פוגשים את אותם אנשים, ויש לנו דרך לעזור אחד לשני ולהם. יש לך 10 דקות לשיחה השבוע?';

/** A first map of where nonprofit managers are, so the page is useful on the first visit. All editable. */
const DEFAULT_CATEGORIES: { name: string; why: string }[] = [
  { name: 'רואי חשבון ומבקרי עמותות', why: 'לכל עמותה יש רואה חשבון. הוא רואה ראשון את הקשיים: גירעון, תלות בתורם אחד, ניהול חלש.' },
  { name: 'עורכי דין לעמותות', why: 'הקמה, תקנון, אישור ניהול תקין, סעיף 46. פוגשים מנהלים בנקודות מפנה.' },
  { name: 'מנהלי חשבונות ושכר לעמותות', why: 'עובדים עם המנהל כל חודש ושומעים מה כואב לו.' },
  { name: 'כותבי בקשות ויועצי גיוס משאבים', why: 'משלימים אותי: הם מביאים כסף, אני בונה את הארגון שיודע להשתמש בו.' },
  { name: 'קרנות, תורמים ונציגיהם', why: 'רוצים שהעמותות שהם תומכים בהן יהיו מנוהלות טוב. יכולים להמליץ או לממן ליווי.' },
  { name: 'ליווי הקמת עמותות וניהול תקין', why: 'פוגשים עמותות בהתחלה, כשהן הכי צריכות כיוון.' },
  { name: 'תוכנות לעמותות, CRM וסליקת תרומות', why: 'כל עמותה שמטמיעה מערכת צריכה גם סדר בתהליכים.' },
  { name: 'מעצבים, בוני אתרים ומשווקים לעמותות', why: 'מגיעים אליהם כשרוצים "לצמוח". הרבה פעמים הבעיה האמיתית היא אסטרטגיה.' },
  { name: 'קורסים והכשרות למנהלי עמותות', why: 'הקהל שלי יושב שם. אפשר להרצות, לתת כלי, או להיות מומלץ.' },
  { name: 'כנסים ואירועים של המגזר השלישי', why: 'מנהלים רבים במקום אחד. הרצאה או דוכן שווים עשרות פגישות.' },
  { name: 'קבוצות וואטסאפ ופייסבוק של מנהלי עמותות', why: 'מנהלי הקבוצה הם שומרי הסף. ערך שאני נותן שם מביא פניות.' },
  { name: 'ארגוני גג ופורומים של עמותות', why: 'מחברים עמותות באותו תחום, ומחפשים תוכן ומומחים לחברים שלהם.' },
  { name: 'רשויות מקומיות ומחלקות קהילה', why: 'עובדות עם הרבה עמותות בעיר ורוצות שיהיו חזקות.' },
  { name: 'בנקאים ויועצי ביטוח לעמותות', why: 'פוגשים את המנהל בהחלטות כסף, ושומעים על תוכניות לצמוח.' },
  { name: 'יועצים ומאמנים משלימים (לא מתחרים)', why: 'מאמני מנהלים, יועצי ארגון, מומחי דיגיטל: הפניות הדדיות.' },
];

/** Puts the first map in place once, when there are no categories at all. */
export async function ensureCategories() {
  if (await prisma.partnerCategory.count()) return;
  await prisma.partnerCategory.createMany({ data: DEFAULT_CATEGORIES.map((c, i) => ({ ...c, pitch: DEFAULT_PITCH, order: i })) });
}

export const pitchFor = (template: string | null | undefined, name: string) =>
  (template || DEFAULT_PITCH).replace(/\{שם\}/g, name.trim().split(/\s+/)[0] || name);

/** What needs attention now: follow-ups due, live partnerships gone quiet, open promises both ways, money. */
export async function partnersOverview() {
  const now = new Date();
  const endOfToday = fromIsraelLocal(`${israelDay(now)}T23:59`);
  const quietBefore = new Date(+now - QUIET_DAYS * 86_400_000);
  const [byStage, due, quiet, openDeals, hot, referred] = await Promise.all([
    prisma.partner.groupBy({ by: ['stage'], _count: true }),
    prisma.partner.findMany({
      where: { nextDate: { lte: endOfToday }, stage: { notIn: ['DECLINED'] } },
      orderBy: { nextDate: 'asc' }, take: 30, include: { category: { select: { name: true } } },
    }),
    prisma.partner.findMany({
      where: { stage: { in: LIVE }, OR: [{ lastContactAt: { lt: quietBefore } }, { lastContactAt: null, createdAt: { lt: quietBefore } }] },
      orderBy: { lastContactAt: 'asc' }, take: 20, include: { category: { select: { name: true } } },
    }),
    prisma.partnerDeal.findMany({
      where: { done: false }, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }], take: 60,
      include: { partner: { select: { id: true, name: true } }, client: { select: { id: true, fullName: true } } },
    }),
    prisma.partner.findMany({ where: { hot: true, stage: 'TARGET' }, take: 20, orderBy: { createdAt: 'asc' }, include: { category: { select: { name: true } } } }),
    prisma.client.count({ where: { referredById: { not: null } } }),
  ]);
  const sum = (side: string) => openDeals.filter((d) => d.kind === 'PAYMENT' && d.side === side).reduce((s, d) => s + (d.amount || 0), 0);
  const stages = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  for (const g of byStage) stages[g.stage as Stage] = g._count;
  return {
    stages,
    total: Object.values(stages).reduce((a, b) => a + b, 0),
    due,
    quiet,
    hotNotContacted: hot,
    myPromises: openDeals.filter((d) => d.side === 'ME'),
    theirPromises: openDeals.filter((d) => d.side === 'THEM'),
    money: { iOwe: sum('ME'), owedToMe: sum('THEM') },
    referredClients: referred,
    quietDays: QUIET_DAYS,
  };
}

/** Writes down a contact; a first contact moves a partner off the "on my list" stage. */
export async function logActivity(partnerId: string, a: { kind?: string; text: string; at?: Date; nextStep?: string | null; nextDate?: Date | null; stage?: Stage }) {
  const p = await prisma.partner.findUnique({ where: { id: partnerId } });
  if (!p) return null;
  const at = a.at || new Date();
  const kind = (ACTIVITY_KINDS as readonly string[]).includes(String(a.kind)) ? String(a.kind) : 'NOTE';
  const activity = await prisma.partnerActivity.create({ data: { partnerId, kind, text: a.text.slice(0, 5000), at } });
  const contact = kind !== 'NOTE';
  const stage = a.stage || (contact && p.stage === 'TARGET' ? 'CONTACTED' : undefined);
  await prisma.partner.update({
    where: { id: partnerId },
    data: {
      ...(contact && (!p.lastContactAt || at > p.lastContactAt) ? { lastContactAt: at } : {}),
      ...(stage ? { stage } : {}),
      ...(a.nextStep !== undefined ? { nextStep: a.nextStep || null } : {}),
      ...(a.nextDate !== undefined ? { nextDate: a.nextDate } : {}),
    },
  });
  return activity;
}

export const partnerInclude = {
  category: true,
  activities: { orderBy: { at: 'desc' as const } },
  deals: { orderBy: [{ done: 'asc' as const }, { createdAt: 'desc' as const }], include: { client: { select: { id: true, fullName: true } } } },
  referrals: { select: { id: true, fullName: true, businessName: true, startDate: true } },
};
