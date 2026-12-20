// Partnerships: types and words shared by the pages.
import { Phone, Users2, MessageCircle, Mail, StickyNote } from 'lucide-react';

export type Stage = 'TARGET' | 'CONTACTED' | 'TALKING' | 'AGREED' | 'ACTIVE' | 'PAUSED' | 'DECLINED';
export const STAGES: { key: Stage; label: string; cls: string; hint: string }[] = [
  { key: 'TARGET', label: 'ברשימה שלי', cls: 'bg-slate-100 text-slate-700', hint: 'שמתי עליו עין, עוד לא פניתי' },
  { key: 'CONTACTED', label: 'פניתי', cls: 'bg-sky-100 text-sky-800', hint: 'פניתי, מחכה לתשובה' },
  { key: 'TALKING', label: 'בשיחות', cls: 'bg-amber-100 text-amber-800', hint: 'מדברים, עוד לא סגרנו' },
  { key: 'AGREED', label: 'סיכמנו', cls: 'bg-violet-100 text-violet-800', hint: 'יש הסכמה, צריך להוציא לפועל' },
  { key: 'ACTIVE', label: 'שיתוף פעיל', cls: 'bg-emerald-100 text-emerald-800', hint: 'עובד: הפניות, פרסום, עבודה משותפת' },
  { key: 'PAUSED', label: 'בהמתנה', cls: 'bg-slate-100 text-slate-500', hint: 'לא עכשיו, אולי בהמשך' },
  { key: 'DECLINED', label: 'לא רלוונטי', cls: 'bg-red-50 text-red-600', hint: 'לא מתאים או סירב' },
];
export const stageOf = (s: Stage) => STAGES.find((x) => x.key === s) || STAGES[0];

export const ACTIVITY_KINDS = [
  { key: 'CALL', label: 'שיחה', icon: Phone },
  { key: 'MEETING', label: 'פגישה', icon: Users2 },
  { key: 'WHATSAPP', label: 'וואטסאפ', icon: MessageCircle },
  { key: 'EMAIL', label: 'מייל', icon: Mail },
  { key: 'NOTE', label: 'הערה', icon: StickyNote },
] as const;
export const kindOf = (k: string) => ACTIVITY_KINDS.find((x) => x.key === k) || ACTIVITY_KINDS[4];

export const DEAL_KINDS = [
  { key: 'PAYMENT', label: 'תשלום / עמלה' },
  { key: 'PROMOTION', label: 'פרסום' },
  { key: 'REFERRAL', label: 'הפניית לקוחות' },
  { key: 'EVENT', label: 'אירוע / הרצאה' },
  { key: 'CONTENT', label: 'תוכן משותף' },
  { key: 'OTHER', label: 'אחר' },
] as const;
export const dealKindLabel = (k: string) => DEAL_KINDS.find((x) => x.key === k)?.label || 'אחר';

export interface Category { id: string; name: string; why: string | null; pitch: string | null; order: number; count?: number; live?: number }
export interface Activity { id: string; kind: string; text: string; at: string }
export interface Deal {
  id: string; side: 'ME' | 'THEM'; kind: string; text: string; amount: number | null; dueDate: string | null;
  done: boolean; doneAt: string | null; clientId: string | null; client?: { id: string; fullName: string } | null;
  partner?: { id: string; name: string };
}
export interface Partner {
  id: string; name: string; org: string | null; role: string | null; phone: string | null; email: string | null;
  categoryId: string | null; category?: { id: string; name: string; pitch?: string | null } | null;
  stage: Stage; hot: boolean; source: string | null; notes: string | null; nextStep: string | null; nextDate: string | null;
  lastContactAt: string | null; createdAt: string; updatedAt: string;
  activities?: Activity[]; deals?: Deal[];
  referrals?: { id: string; fullName: string; businessName: string | null; startDate: string }[];
  _count?: { referrals: number; deals: number };
  pitch?: string;
}

const TZ = 'Asia/Jerusalem';
const key = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
export const todayKey = () => key(new Date());
export const daysFrom = (iso: string) => Math.round((Date.parse(key(new Date(iso))) - Date.parse(todayKey())) / 86_400_000);
export const shortDate = (iso: string) => new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: 'numeric', month: 'numeric' }).format(new Date(iso));
export const dateInput = (iso: string | null | undefined) => (iso ? key(new Date(iso)) : '');

/** "היום", "מחר", "באיחור של 3 ימים", "לפני שבוע"... */
export function whenLabel(iso: string) {
  const n = daysFrom(iso);
  if (n === 0) return 'היום';
  if (n === 1) return 'מחר';
  if (n === -1) return 'אתמול';
  if (n > 1 && n < 7) return `בעוד ${n} ימים`;
  if (n < -1 && n > -7) return `לפני ${-n} ימים`;
  if (n <= -7 && n > -60) return `לפני ${Math.round(-n / 7)} שבועות`;
  return shortDate(iso);
}

export const money = (n: number) => `${Math.round(n).toLocaleString('he-IL')} ₪`;

/** wa.me wants the number in international form without "+". */
export function waLink(phone: string, text?: string) {
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('0')) d = `972${d.slice(1)}`;
  return `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
