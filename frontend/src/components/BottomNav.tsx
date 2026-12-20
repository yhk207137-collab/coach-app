// The phone's main menu: four fixed buttons at the bottom and a "+" in the middle.
// Nothing here is new content: every button leads to a page that already exists.
import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import {
  Home, Users, Megaphone, LayoutGrid, Plus, X, FileText, CalendarPlus, UserPlus, Wallet, Target, Share2,
  ListTodo,
} from 'lucide-react';

const MARKETING = ['/marketing', '/social', '/leads', '/partners', '/consults'];
const CLIENTS = ['/clients', '/meetings', '/projects', '/tasks', '/documents'];
const startsWithAny = (path: string, list: string[]) => list.some((p) => path === p || path.startsWith(`${p}/`));

const TABS = [
  { to: '/', label: 'היום', icon: Home, match: (p: string) => p === '/' },
  { to: '/clients', label: 'לקוחות', icon: Users, match: (p: string) => startsWithAny(p, CLIENTS) },
  null, // the + button
  { to: '/marketing', label: 'שיווק', icon: Megaphone, match: (p: string) => startsWithAny(p, MARKETING) },
  { to: '/more', label: 'עוד', icon: LayoutGrid, match: (p: string) => p !== '/' && !startsWithAny(p, [...CLIENTS, ...MARKETING]) },
];

// What the + adds. Each one opens the form that already exists on its page.
export const QUICK_ADD = [
  { to: '/meetings?pending=1', label: 'סיכום פגישה', icon: FileText, tone: 'bg-primary-50 text-primary-700' },
  { to: '/meetings?new=1', label: 'פגישה', icon: CalendarPlus, tone: 'bg-primary-50 text-primary-700' },
  { to: '/clients?new=1', label: 'לקוח', icon: UserPlus, tone: 'bg-primary-50 text-primary-700' },
  { to: '/tasks?new=1', label: 'משימה', icon: ListTodo, tone: 'bg-primary-50 text-primary-700' },
  { to: '/payments?new=1', label: 'כסף שהתקבל', icon: Wallet, tone: 'bg-amber-50 text-amber-700' },
  { to: '/leads?new=1', label: 'ליד', icon: Target, tone: 'bg-amber-50 text-amber-700' },
  { to: '/social?add=1', label: 'פוסט שעלה', icon: Share2, tone: 'bg-emerald-50 text-emerald-700' },
];

export function QuickAddSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-900/40 animate-fade-in" onClick={onClose}>
      <div data-quick-add className="w-full max-w-lg rounded-t-3xl bg-white px-4 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">מה להוסיף?</h2>
          <button type="button" onClick={onClose} className="rounded-xl p-2 text-slate-400 hover:bg-slate-100" aria-label="סגירה"><X className="h-5 w-5" /></button>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {QUICK_ADD.map(({ to, label, icon: Icon, tone }) => (
            <button key={to} type="button" onClick={() => { onClose(); navigate(to); }}
              className="flex flex-col items-center gap-2 rounded-2xl border border-slate-200 px-1 py-3.5 text-sm font-semibold text-slate-800 active:scale-95 transition-transform">
              <span className={clsx('grid h-11 w-11 place-items-center rounded-xl', tone)}><Icon className="h-5 w-5" /></span>
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function BottomNav() {
  const { pathname } = useLocation();
  const [adding, setAdding] = useState(false);
  useEffect(() => setAdding(false), [pathname]);

  return (
    <>
      <nav data-bottom-nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]">
        <div className="flex h-16 items-stretch">
          {TABS.map((t, i) => t === null ? (
            <div key="plus" className="flex flex-1 justify-center">
              <button type="button" data-quick-add-button onClick={() => setAdding(true)} aria-label="הוספה מהירה"
                className="-mt-5 grid h-14 w-14 place-items-center rounded-2xl bg-navy-900 text-primary-300 shadow-lg shadow-navy-900/30 active:scale-95 transition-transform">
                <Plus className="h-7 w-7" strokeWidth={2.5} />
              </button>
            </div>
          ) : (
            <NavLink key={i} to={t.to} end={t.to === '/'}
              className={clsx('flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold',
                t.match(pathname) ? 'text-primary-600' : 'text-slate-400')}>
              <t.icon className="h-[22px] w-[22px]" strokeWidth={t.match(pathname) ? 2.4 : 2} />
              {t.label}
            </NavLink>
          ))}
        </div>
      </nav>
      <QuickAddSheet open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
