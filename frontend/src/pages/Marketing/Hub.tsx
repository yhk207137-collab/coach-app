// "שיווק" on the phone: one place for everything that brings people in.
// Each card opens the page that already exists for it.
import { Link } from 'react-router-dom';
import { Activity, Mail, MailCheck, BookUser, Share2, Target, CalendarCheck, FileText, FileSignature, ChevronLeft } from 'lucide-react';

const SECTIONS = [
  {
    title: 'המדריך והדיוור',
    items: [
      { to: '/marketing/tracking', icon: Activity, label: 'מעקב דיוור', note: 'כמה פתחו את המייל, נכנסו, נרשמו והורידו' },
      { to: '/marketing/campaigns', icon: Mail, label: 'דיוור', note: 'ניוזלטרים וקמפיינים' },
      { to: '/marketing/sent', icon: MailCheck, label: 'מיילים שנשלחו', note: 'כל מייל שיצא מהמערכת' },
      { to: '/marketing/contacts', icon: BookUser, label: 'אנשי קשר לדיוור', note: 'הרשימה, תגיות וייבוא' },
    ],
  },
  {
    title: 'רשתות',
    items: [{ to: '/social', icon: Share2, label: 'רשתות חברתיות', note: 'סטטוס וואטסאפ ולינקדאין: מה מתוכנן ומה עלה' }],
  },
  {
    title: 'מכירות',
    items: [
      { to: '/leads', icon: Target, label: 'לידים', note: 'מי פנה ומה השלב הבא' },
      { to: '/consults', icon: CalendarCheck, label: 'פגישות הקפצה', note: 'שיחות שנקבעו מהדף' },
      { to: '/quotes', icon: FileText, label: 'הצעות מחיר', note: '' },
      { to: '/contracts', icon: FileSignature, label: 'חוזים', note: '' },
    ],
  },
];

export default function MarketingHub() {
  return (
    <div className="space-y-6 max-w-3xl">
      <h1 className="page-title">שיווק</h1>
      {SECTIONS.map((s) => (
        <section key={s.title}>
          <h2 className="mb-2.5 text-sm font-bold text-slate-500">{s.title}</h2>
          <div className="card divide-y divide-slate-100 p-0 overflow-hidden">
            {s.items.map(({ to, icon: Icon, label, note }) => (
              <Link key={to} to={to} className="flex items-center gap-3 px-4 py-3.5 hover:bg-slate-50">
                <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-xl bg-primary-50 text-primary-700"><Icon className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-slate-900">{label}</span>
                  {note && <span className="block text-xs text-slate-500">{note}</span>}
                </span>
                <ChevronLeft className="h-4 w-4 flex-shrink-0 text-slate-300" />
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
