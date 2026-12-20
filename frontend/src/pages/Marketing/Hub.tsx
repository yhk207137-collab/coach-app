// "שיווק": one place for everything that brings people in.
// Top: the guide's way from the landing page to the download. Below: the latest newsletters,
// the promotions and where people came from. All numbers come from the pages that already exist
// (מעקב דיוור, דיוור), so this page and those pages always agree; each part leads to its full page.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { format } from 'date-fns';
import {
  Activity, Mail, MailCheck, BookUser, Share2, Target, CalendarCheck, FileText, FileSignature, ChevronLeft, Plus, Loader2,
  Handshake,
} from 'lucide-react';
import api from '../../services/api';
import type { Promotion } from './Promotions';

interface Funnel { visitors: number; visits: number; signups: number; guideSent: number; opened: number; downloaded: number }
interface TrackingData { days: number; funnel: Funnel; sources: { source: string; visitors: number; signups: number }[] }
interface CampaignStats { sent: number; opened: number; clicked: number; downloaded: number }
interface CampaignRow { id: string; name: string; status: string; sentAt: string | null; startedAt: string | null; stats: CampaignStats }

const PERIODS = [{ days: 7, label: '7 ימים' }, { days: 30, label: '30 יום' }, { days: 90, label: '90 יום' }, { days: 0, label: 'מההתחלה' }];
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);
const israelDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d);

const TOOLS = [
  { to: '/marketing/tracking', icon: Activity, label: 'מעקב דיוור', note: 'כל הפרטים: יום אחרי יום, מי עשה מה, פרסומים' },
  { to: '/marketing/campaigns', icon: Mail, label: 'דיוור', note: 'ניוזלטרים, קמפיינים ומייל הברוכים הבאים' },
  { to: '/marketing/sent', icon: MailCheck, label: 'מיילים שנשלחו', note: 'כל מייל שיצא מהמערכת' },
  { to: '/marketing/contacts', icon: BookUser, label: 'אנשי קשר לדיוור', note: 'הרשימה, תגיות וייבוא' },
  { to: '/social', icon: Share2, label: 'רשתות חברתיות', note: 'סטטוס וואטסאפ ולינקדאין: מה מתוכנן ומה עלה' },
  { to: '/partners', icon: Handshake, label: 'שיתופי פעולה', note: 'מי פוגש את מנהלי העמותות לפניי: פניות, שיחות והסכמות' },
  { to: '/leads', icon: Target, label: 'לידים', note: 'מי פנה ומה השלב הבא' },
  { to: '/consults', icon: CalendarCheck, label: 'פגישות הקפצה', note: 'שיחות שנקבעו מהדף' },
  { to: '/quotes', icon: FileText, label: 'הצעות מחיר', note: '' },
  { to: '/contracts', icon: FileSignature, label: 'חוזים', note: '' },
];

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-500">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const More = ({ to, label }: { to: string; label: string }) => (
  <Link to={to} className="flex items-center gap-0.5 text-xs font-semibold text-primary-600 hover:underline">{label}<ChevronLeft className="h-3.5 w-3.5" /></Link>
);

// The guide, step by step. Each bar is measured against the first step; the % is out of the step before it.
function GuideFunnel({ f }: { f: Funnel }) {
  const steps = [
    { label: 'נכנסו לדף', value: f.visitors, hint: 'מבקרים שונים' },
    { label: 'השאירו פרטים', value: f.signups, hint: '' },
    { label: 'קיבלו את המדריך', value: f.guideSent, hint: 'במייל' },
    { label: 'פתחו את המייל', value: f.opened, hint: '' },
    { label: 'הורידו', value: f.downloaded, hint: 'את המדריך' },
  ];
  const top = Math.max(steps[0].value, ...steps.map((s) => s.value), 1);
  return (
    <div data-guide-funnel className="space-y-2.5">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].value : 0;
        const w = Math.max(4, Math.round((s.value / top) * 100));
        return (
          <div key={s.label} className="flex items-center gap-3">
            <div className="w-24 flex-shrink-0 sm:w-32">
              <p className="text-sm font-semibold leading-tight text-slate-800">{s.label}</p>
              {s.hint && <p className="text-[11px] leading-tight text-slate-400">{s.hint}</p>}
            </div>
            <div className="min-w-0 flex-1">
              <div className="h-8 rounded-lg bg-slate-100">
                <div className="flex h-8 min-w-[2.75rem] items-center justify-end rounded-lg px-2 text-sm font-bold text-navy-900 tabular-nums"
                  style={s.value > 0 ? { width: `${w}%`, background: 'linear-gradient(270deg, #00a4ba, #5ce1e6)' } : { width: 0 }}>
                  {s.value.toLocaleString('he-IL')}
                </div>
              </div>
            </div>
            <span className="w-10 flex-shrink-0 text-left text-xs font-semibold text-slate-500 tabular-nums">{i > 0 && prev > 0 && s.value <= prev ? `${pct(s.value, prev)}%` : ''}</span>
          </div>
        );
      })}
    </div>
  );
}

function Stat({ value, label, sub }: { value: number; label: string; sub?: string }) {
  return (
    <span className="rounded-xl bg-slate-50 px-1 py-2 text-center">
      <span className="block text-base font-bold leading-tight text-slate-900 tabular-nums">{value.toLocaleString('he-IL')}</span>
      <span className="block text-[11px] leading-tight text-slate-500">{label}</span>
      {sub && <span className="block text-[11px] font-semibold text-primary-700">{sub}</span>}
    </span>
  );
}

export default function MarketingHub() {
  const navigate = useNavigate();
  const [days, setDays] = useState(30);

  // The same requests (and the same cache) as the מעקב דיוור and דיוור pages.
  const { data: tracking, isLoading } = useQuery<TrackingData>({
    queryKey: ['marketing-tracking', days],
    queryFn: () => api.get('/marketing/tracking', { params: { days } }).then((r) => r.data),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
  });
  const { data: campaigns = [] } = useQuery<CampaignRow[]>({
    queryKey: ['campaigns'],
    queryFn: () => api.get('/marketing/campaigns').then((r) => r.data),
  });
  const { data: promoData } = useQuery<{ defaultUrl: string; promotions: Promotion[] }>({
    queryKey: ['marketing-promotions'],
    queryFn: () => api.get('/marketing/promotions').then((r) => r.data),
    refetchInterval: 60_000,
  });

  const fromDay = days ? israelDay(new Date(Date.now() - days * 86_400_000)) : '';
  const sentCampaigns = campaigns
    .filter((c) => ['SENT', 'SENDING', 'PAUSED'].includes(c.status) && (c.sentAt || c.startedAt))
    .sort((a, b) => Date.parse(b.sentAt || b.startedAt!) - Date.parse(a.sentAt || a.startedAt!))
    .slice(0, 3);
  const promotions = (promoData?.promotions || [])
    .filter((p) => !fromDay || p.day >= fromDay)
    .sort((a, b) => b.visitors + b.mailReaders - (a.visitors + a.mailReaders))
    .slice(0, 5);
  const sources = (tracking?.sources || []).slice(0, 5);

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">שיווק</h1>
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {PERIODS.map((p) => (
            <button key={p.days} type="button" onClick={() => setDays(p.days)} className={clsx('chip py-1 text-xs', days === p.days && 'chip-on')}>{p.label}</button>
          ))}
        </div>
      </div>

      <Section title="המדריך: מהדף ועד ההורדה" action={<More to="/marketing/tracking" label="כל הפרטים" />}>
        <div className="card">
          {isLoading || !tracking ? <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-slate-300" /></div> : <GuideFunnel f={tracking.funnel} />}
          <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-400">האחוז ליד כל שלב הוא מתוך השלב שלפניו. המספרים זהים לעמוד "מעקב דיוור".</p>
        </div>
      </Section>

      <Section title="דיוור אחרון" action={<More to="/marketing/campaigns" label="כל הדיוורים" />}>
        {sentCampaigns.length === 0 ? (
          <Link to="/marketing/campaigns?new=1" className="card flex items-center gap-2 text-sm font-semibold text-primary-700"><Plus className="h-4 w-4" />עוד לא נשלח דיוור. ליצירת הראשון</Link>
        ) : (
          <div className="space-y-3">
            {sentCampaigns.map((c) => (
              <button key={c.id} type="button" data-hub-campaign onClick={() => navigate(`/marketing/campaigns/${c.id}/report`)} className="card w-full text-right">
                <span className="mb-2 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{c.name}</span>
                  <span className="flex-shrink-0 text-xs text-slate-500">{c.status === 'SENT' ? format(new Date(c.sentAt || c.startedAt!), 'd/M/yy') : 'בשליחה'}</span>
                  <ChevronLeft className="h-4 w-4 flex-shrink-0 text-slate-300" />
                </span>
                <span className="grid grid-cols-4 gap-1.5">
                  <Stat value={c.stats.sent} label="נשלחו" />
                  <Stat value={c.stats.opened} label="פתחו" sub={`${pct(c.stats.opened, c.stats.sent)}%`} />
                  <Stat value={c.stats.clicked} label="הקליקו" sub={`${pct(c.stats.clicked, c.stats.sent)}%`} />
                  <Stat value={c.stats.downloaded} label="הורידו" sub={`${pct(c.stats.downloaded, c.stats.sent)}%`} />
                </span>
              </button>
            ))}
          </div>
        )}
        <Link to="/marketing/campaigns?new=1" className="btn-secondary mt-3 w-full justify-center text-sm"><Plus className="h-4 w-4" />דיוור חדש</Link>
      </Section>

      <Section title="פרסומים" action={<More to="/marketing/tracking#promotions" label="כל הפרסומים" />}>
        {promotions.length === 0 ? (
          <p className="card text-sm text-slate-500">אין פרסומים בתקופה הזאת.</p>
        ) : (
          <div className="card divide-y divide-slate-100 p-0 overflow-hidden">
            {promotions.map((p) => (
              <Link key={p.id} to="/marketing/tracking#promotions" data-hub-promotion className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-slate-900">{p.name}</span>
                  <span className="block text-xs text-slate-500">
                    {p.mailReaders > 0 && <>פתחו מייל {p.mailReaders} · </>}נכנסו {p.visitors} · נרשמו {p.signups} · הורידו {p.downloads}
                  </span>
                </span>
                <ChevronLeft className="h-4 w-4 flex-shrink-0 text-slate-300" />
              </Link>
            ))}
          </div>
        )}
        <Link to="/marketing/tracking?newpromo=1#promotions" className="btn-secondary mt-3 w-full justify-center text-sm"><Plus className="h-4 w-4" />קישור לפרסום חדש</Link>
      </Section>

      {sources.length > 0 && (
        <Section title="מאיפה הגיעו לדף" action={<More to="/marketing/tracking" label="הכל" />}>
          <div className="card divide-y divide-slate-100 p-0 overflow-hidden">
            {sources.map((s) => (
              <div key={s.source} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{s.source}</span>
                <span className="flex-shrink-0 text-slate-500">נכנסו <b className="text-slate-900">{s.visitors}</b></span>
                <span className="w-20 flex-shrink-0 text-left text-slate-500">נרשמו <b className="text-slate-900">{s.signups}</b></span>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="כל כלי השיווק">
        <div className="card divide-y divide-slate-100 p-0 overflow-hidden">
          {TOOLS.map(({ to, icon: Icon, label, note }) => (
            <Link key={to} to={to} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
              <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-xl bg-primary-50 text-primary-700"><Icon className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-slate-900">{label}</span>
                {note && <span className="block text-xs text-slate-500">{note}</span>}
              </span>
              <ChevronLeft className="h-4 w-4 flex-shrink-0 text-slate-300" />
            </Link>
          ))}
        </div>
      </Section>
    </div>
  );
}
