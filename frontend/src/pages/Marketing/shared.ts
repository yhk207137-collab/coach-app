import {
  Image as ImageIcon, Type, Heading1, RectangleHorizontal, Minus, MoveVertical, Columns2, Quote, Sparkles, MailPlus, Video,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../services/api';

export type Align = 'right' | 'center' | 'left';
export type BlockType = 'logo' | 'heading' | 'text' | 'quote' | 'image' | 'button' | 'divider' | 'spacer' | 'imageText' | 'video' | 'guideByMail';

export interface Block {
  id: string;
  type: BlockType;
  [key: string]: any;
}

export interface DesignSettings {
  bg: string;
  contentBg: string;
  brand: string;
  textColor: string;
  font: 'arial' | 'heebo';
}

export interface Design {
  settings: DesignSettings;
  blocks: Block[];
}

export type CampaignStatus = 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'ACTIVE' | 'PAUSED';

export interface CampaignStats {
  recipients: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  downloaded: number;
  unsubscribed: number;
  failed: number;
  pending: number;
  stopped?: number;
  unconfirmed?: number;
}

export interface Campaign {
  id: string;
  kind: 'BROADCAST' | 'WELCOME';
  name: string;
  subject: string;
  preheader: string | null;
  fromName: string | null;
  markAsAd: boolean;
  design: Design;
  audienceTags: string[];
  status: CampaignStatus;
  scheduledAt: string | null;
  startedAt: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  stats?: CampaignStats;
}

export type ContactStatus = 'SUBSCRIBED' | 'UNSUBSCRIBED' | 'BOUNCED' | 'COMPLAINED' | 'NO_CONSENT';

export interface Contact {
  id: string;
  email: string;
  name: string | null;
  firstName: string | null;
  phone: string | null;
  status: ContactStatus;
  source: string | null;
  tags: string[];
  notes: string | null;
  consentAt: string | null;
  consentText: string | null;
  consentPage: string | null;
  consentIp?: string | null;
  consentMethod?: string | null;
  unsubscribedAt: string | null;
  createdAt: string;
  // Where this person stands in the CRM (same email or phone)
  crm: { leadId: string | null; leadStage: string | null; clientId: string | null };
}

export interface MarketingSettings {
  senderName: string;
  replyTo: string;
  businessName: string;
  address: string;
  details: string;
  reason: string;
  brand: string;
  logoUrl: string;
  guideUrl: string;
  guideName: string;
}

export interface PageVisit {
  id: string;
  page: string;
  source: string | null;
  referrer: string | null;
  sourceLabel: string;
  createdAt: string;
}

export interface DomainStatus {
  ready: boolean;
  from: string;
  domain: string;
  reason: 'ok' | 'no-key' | 'no-domain' | 'not-added' | 'not-verified';
}

export interface MediaItem {
  id: string;
  url: string;
  name: string;
  width: number | null;
  height: number | null;
  createdAt: string;
}

export const CONTACT_STATUS: Record<ContactStatus, { label: string; cls: string }> = {
  SUBSCRIBED: { label: 'רשום', cls: 'bg-emerald-100 text-emerald-700' },
  UNSUBSCRIBED: { label: 'הוסר', cls: 'bg-slate-100 text-slate-500' },
  BOUNCED: { label: 'כתובת שגויה', cls: 'bg-amber-100 text-amber-700' },
  COMPLAINED: { label: 'דיווח ספאם', cls: 'bg-red-100 text-red-600' },
  NO_CONSENT: { label: 'בלי הסכמה', cls: 'bg-amber-100 text-amber-700' },
};

export const CONSENT_METHOD: Record<string, string> = {
  checkbox: 'סימן/ה תיבת הסכמה בטופס ההרשמה',
  form: 'שלח/ה את טופס ההרשמה (גרסה ישנה, בלי תיבת סימון)',
  manual: 'נוסף/ה ידנית, עם אישור שהסכים/ה',
  import: 'ייבוא מרשימת נרשמים',
  resubscribe: 'חזר/ה לרשימה בעצמו/ה',
};

export const CAMPAIGN_STATUS: Record<CampaignStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'טיוטה', cls: 'bg-slate-100 text-slate-600' },
  SCHEDULED: { label: 'מתוזמן', cls: 'bg-blue-100 text-blue-700' },
  SENDING: { label: 'בשליחה', cls: 'bg-amber-100 text-amber-700' },
  SENT: { label: 'נשלח', cls: 'bg-emerald-100 text-emerald-700' },
  ACTIVE: { label: 'פעיל', cls: 'bg-emerald-100 text-emerald-700' },
  PAUSED: { label: 'כבוי', cls: 'bg-slate-100 text-slate-500' },
};

let seq = 0;
export const newId = () => `b${Date.now().toString(36)}${(seq++).toString(36)}`;

export const BLOCKS: { type: BlockType; label: string; icon: any; create: (brand: string) => Block }[] = [
  { type: 'heading', label: 'כותרת', icon: Heading1, create: () => ({ id: newId(), type: 'heading', size: 'lg', align: 'right', html: 'כותרת חדשה' }) },
  { type: 'text', label: 'טקסט', icon: Type, create: () => ({ id: newId(), type: 'text', align: 'right', html: 'כתבו כאן את הטקסט שלכם.' }) },
  { type: 'image', label: 'תמונה', icon: ImageIcon, create: () => ({ id: newId(), type: 'image', src: '', alt: '', width: 100, align: 'center', rounded: true }) },
  { type: 'video', label: 'סרטון', icon: Video, create: () => ({ id: newId(), type: 'video', url: '', src: '', text: 'לצפייה בסרטון', width: 100, align: 'center', rounded: true, download: true, attach: false }) },
  { type: 'button', label: 'כפתור', icon: RectangleHorizontal, create: () => ({ id: newId(), type: 'button', text: 'לחצו כאן', url: '', align: 'right', radius: 10 }) },
  { type: 'imageText', label: 'תמונה + טקסט', icon: Columns2, create: () => ({ id: newId(), type: 'imageText', src: '', alt: '', imageSide: 'right', html: '<strong>כותרת קטנה</strong><br>טקסט קצר שמסביר את התמונה.' }) },
  { type: 'quote', label: 'מסגרת הדגשה', icon: Quote, create: () => ({ id: newId(), type: 'quote', html: '<strong>טיפ:</strong> משפט חשוב שרוצים להדגיש.' }) },
  { type: 'divider', label: 'קו מפריד', icon: Minus, create: () => ({ id: newId(), type: 'divider', color: '#e2e8f0', thickness: 1 }) },
  { type: 'spacer', label: 'רווח', icon: MoveVertical, create: () => ({ id: newId(), type: 'spacer', height: 24 }) },
  { type: 'logo', label: 'לוגו', icon: Sparkles, create: () => ({ id: newId(), type: 'logo', src: '', width: 30, align: 'center' }) },
];

// Offered only in emails that carry the offer and a link to it (see the editor), not in the general list.
export const GUIDE_MAIL_BLOCK = {
  type: 'guideByMail' as BlockType, label: 'כפתור קבלה במייל', icon: MailPlus,
  create: () => ({ id: newId(), type: 'guideByMail' as BlockType, text: 'אין לך דפדפן? קבל את המדריך במייל', align: 'center' }),
};

export const blockLabel = (type: BlockType) => (type === 'guideByMail' ? GUIDE_MAIL_BLOCK.label : BLOCKS.find((b) => b.type === type)?.label ?? type);

// Same limit as the server (emailRender.ts): above it a video goes as a link only.
export const VIDEO_ATTACH_MAX = 15 * 1024 * 1024;
export const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)}MB`;

export const RICH_TYPES: BlockType[] = ['heading', 'text', 'quote', 'imageText'];

export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export const COLOR_SWATCHES = ['#0a1e3c', '#007f91', '#5ce1e6', '#1e293b', '#475569', '#2563eb', '#059669', '#d97706', '#dc2626', '#ffffff'];

export const HEADING_SIZES = { xl: 30, lg: 24, md: 20 } as const;

// Continues a stopped campaign, only to those who did not get it yet. Returns false if the owner said no.
export async function resumeStopped(c: { id: string; name: string; stats?: { stopped?: number } }) {
  const n = c.stats?.stopped ?? 0;
  if (!confirm(`להמשיך לשלוח את "${c.name}" ל־${n} שעוד לא קיבלו?\nמי שכבר קיבל לא יקבל שוב.`)) return false;
  try {
    const { data } = await api.post(`/marketing/campaigns/${c.id}/resume`);
    if (data.queued) toast.success(`השליחה ממשיכה ל־${data.queued} נמענים${data.gotElsewhere ? ` (${data.gotElsewhere} כבר קיבלו מייל עם אותו נושא, ולא יקבלו שוב)` : ''}`);
    else toast.success('כולם כבר קיבלו מייל עם אותו נושא. אין למי להמשיך לשלוח.');
    return true;
  } catch (err: any) {
    toast.error(err.response?.data?.error || 'ההמשך נכשל');
    return false;
  }
}
