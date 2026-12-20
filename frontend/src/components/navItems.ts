// Every page of the system, in the groups the side menu and the "עוד" page show.
// One list, so the menu on the computer and the phone never disagree.
import {
  Users, Calendar, CheckSquare, CreditCard, FolderOpen, Sparkles, CalendarDays,
  BarChart2, FileText, FolderKanban, FileSignature, Target, Package, Mail, BookUser,
  Megaphone, Wallet, CalendarClock, Activity, CalendarCheck, MailCheck, Share2, Bot, Handshake,
} from 'lucide-react';

export interface NavItem { to: string; icon: any; label: string }
export interface NavGroup { key: string; label: string; icon: any; items: NavItem[] }

export const GROUPS: NavGroup[] = [
  {
    key: 'sales', label: 'מכירות ושיווק', icon: Megaphone,
    items: [
      { to: '/leads', icon: Target, label: 'לידים – CRM' },
      { to: '/partners', icon: Handshake, label: 'שיתופי פעולה' },
      { to: '/consults', icon: CalendarCheck, label: 'פגישות הקפצה' },
      { to: '/quotes', icon: FileText, label: 'הצעות מחיר' },
      { to: '/contracts', icon: FileSignature, label: 'חוזים' },
      { to: '/marketing/campaigns', icon: Mail, label: 'דיוור' },
      { to: '/marketing/sent', icon: MailCheck, label: 'מיילים שנשלחו' },
      { to: '/marketing/tracking', icon: Activity, label: 'מעקב דיוור' },
      { to: '/marketing/contacts', icon: BookUser, label: 'אנשי קשר לדיוור' },
      { to: '/social', icon: Share2, label: 'רשתות חברתיות' },
    ],
  },
  {
    key: 'clients', label: 'לקוחות ופרויקטים', icon: Users,
    items: [
      { to: '/clients', icon: Users, label: 'לקוחות' },
      { to: '/projects', icon: FolderKanban, label: 'פרויקטים' },
      { to: '/tasks', icon: CheckSquare, label: 'משימות' },
      { to: '/documents', icon: FolderOpen, label: 'מסמכים' },
    ],
  },
  {
    key: 'schedule', label: 'יומן ופגישות', icon: CalendarClock,
    items: [
      { to: '/calendar', icon: CalendarDays, label: 'יומן' },
      { to: '/meetings', icon: Calendar, label: 'פגישות' },
      { to: '/ai', icon: Sparkles, label: 'AI – תמלול' },
      { to: '/assistant', icon: Bot, label: 'עוזר וואטסאפ' },
    ],
  },
  {
    key: 'finance', label: 'כספים', icon: Wallet,
    items: [
      { to: '/payments', icon: CreditCard, label: 'תשלומים' },
      { to: '/accounting', icon: BarChart2, label: 'הנהלת חשבונות' },
      { to: '/services', icon: Package, label: 'קטלוג שירותים' },
    ],
  },
];

