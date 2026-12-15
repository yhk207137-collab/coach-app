import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, Link } from 'react-router-dom';
import { format } from 'date-fns';
import { he } from 'date-fns/locale';
import clsx from 'clsx';
import {
  TrendingUp, TrendingDown, Wallet, CalendarClock, Repeat, Target, AlertTriangle, Clock, Info, ArrowLeft,
  Calendar, FolderKanban, Users, Mail, CheckCircle2, Plus, FileText, Send, Table2, BarChart3, ChevronLeft, MailOpen, Briefcase, Eye, EyeOff,
} from 'lucide-react';
import api from '../../services/api';
import { C_COLLECTED, C_EXPECTED, HBar, Legend, MonthPoint, RevenueChart, RevenueTable, Sparkline, StackedHBar, ils } from './charts';
import { lateBy } from '../Projects/ProjectSchedule';

interface Attention { kind: string; severity: 'critical' | 'warning' | 'info'; title: string; detail: string; amount?: number; href: string }
interface UpcomingItem { key: string; kind: 'meeting' | 'consult'; date: string; duration: number; title: string; detail: string; status: string | null; href: string }
interface MeetingItem { id: string; date: string; duration: number; type: string; clientId: string; name: string }
interface ProjectItem { id: string; name: string; status: string; client: { id: string; fullName: string }; budget: number | null; endDate: string | null; daysLeft: number | null; behind: boolean; tasksTotal: number; tasksDone: number }
interface DeadlineItem { key: string; kind: keyof typeof DEADLINE_KIND; title: string; who: string; date: string; daysLeft: number; href: string }
type RecentSend =
  | { key: string; kind: 'campaign'; name: string; at: string; sending: boolean; href: string; sent: number; opened: number; clicked: number; downloaded: number }
  | { key: string; kind: 'promotion'; name: string; at: string; sending: boolean; href: string; mailOpened: number; visitors: number; signups: number; downloaded: number };
interface DashboardData {
  greeting: string;
  firstName: string;
  revenue: { thisMonth: number; lastMonth: number; lastMonthToDate: number; ytd: number; lastYtd: number; monthly: MonthPoint[] };
  receivables: { outstanding: number; clientsOwing: number; overdueAmount: number; overdueCount: number };
  forecast: { next30: number; items: { id: string; clientId: string; name: string; amount: number; date: string; note: string | null }[] };
  mrr: { amount: number; clients: number };
  pipeline: {
    stages: { key: string; label: string; count: number; value: number }[];
    openLeadsCount: number; openLeadsValue: number; openQuotesCount: number; openQuotesValue: number;
    winRate: number | null; quoteAcceptance: number | null;
  };
  topClients: { id: string; name: string; paid: number; outstanding: number }[];
  clients: { active: number; newThisMonth: number; byType: { SESSION: number; RETAINER: number; PROJECT: number } };
  meetings: { today: MeetingItem[]; week: MeetingItem[]; upcoming: UpcomingItem[]; upcomingTotal: number; needSummary?: MeetingItem[]; needSummaryTotal?: number; thisMonth: number; lastMonth: number };
  tasks: { open: number; overdue: number; week: { id: string; title: string; dueDate: string; clientId: string; name: string }[] };
  projects: { active: ProjectItem[]; count: number; planning: number; budget: number };
  moneyInWork: { total: number; paid: number; owed: number; notCharged: number; clients: { id: string; name: string; total: number; paid: number; owed: number; notCharged: number }[] };
  deadlines: { items: DeadlineItem[]; late: number; week: number; month: number; undatedProjects: number; undatedTasks: number };
  attention: Attention[];
  attentionTotal: number;
  marketing: { subscribers: number; newSubscribers: number; recentSends?: RecentSend[]; lastCampaign: { id: string; name: string; sentAt: string; sent: number; openRate: number; clickRate: number } | null };
}

const SEVERITY = {
  critical: { icon: AlertTriangle, label: 'דחוף', cls: 'text-red-600 bg-red-50' },
  warning: { icon: Clock, label: 'לטיפול', cls: 'text-amber-700 bg-amber-50' },
  info: { icon: Info, label: 'כדאי', cls: 'text-slate-600 bg-slate-100' },
};

const DEADLINE_KIND = {
  'project-end': 'סיום פרויקט',
  'project-start': 'התחלת פרויקט',
  task: 'משימה',
  quote: 'תוקף הצעת מחיר',
  contract: 'סיום חוזה',
};
const DEADLINES_SHOWN = 6;
const HIDDEN = "₪ ••••";
const MONEY_KEY = "dashboard_show_money";

const CONSULT_STATUS: Record<string, { label: string; cls: string }> = {
  BOOKED: { label: "נקבעה", cls: "bg-slate-100 text-slate-600" },
  CONFIRMED: { label: "אישר הגעה", cls: "bg-emerald-50 text-emerald-700" },
  NOT_CONFIRMED: { label: "לא אישר", cls: "bg-red-50 text-red-600" },
};

const israelDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(iso));
function groupByDay(items: UpcomingItem[]) {
  const map = new Map<string, UpcomingItem[]>();
  for (const it of items) { const k = israelDay(it.date); map.set(k, [...(map.get(k) || []), it]); }
  return [...map.entries()];
}
// "עוד 25 דק׳" / "עכשיו" for a meeting in the next three hours.
function startsIn(iso: string) {
  const min = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  if (min <= 0) return 'עכשיו';
  if (min < 60) return `עוד ${min} דק׳`;
  if (min < 180) return `עוד ${Math.floor(min / 60) === 1 ? 'שעה' : 'שעתיים'}${min % 60 ? ` ו-${min % 60} דק׳` : ''}`;
  return '';
}
function relativeDayLabel(iso: string) {
  const diff = Math.round((Date.parse(israelDay(iso)) - Date.parse(israelDay(new Date().toISOString()))) / 86_400_000);
  if (diff === 0) return "היום";
  if (diff === 1) return "מחר";
  if (diff === -1) return "אתמול";
  return format(new Date(iso), "EEEE d/M", { locale: he });
}
const IN_WORK_SHOWN = 5;
const C_NOT_CHARGED = '#cbd5e1';

const dueLabel = (n: number) => (n < 0 ? lateBy(-n) : n === 0 ? 'היום' : n === 1 ? 'מחר' : n === 2 ? 'בעוד יומיים' : `בעוד ${n} ימים`);

function DueBadge({ days }: { days: number }) {
  const Icon = days < 0 ? AlertTriangle : days <= 7 ? Clock : null;
  return (
    <span className={clsx('badge gap-1 whitespace-nowrap flex-shrink-0', days < 0 ? 'bg-red-50 text-red-600' : days <= 7 ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600')}>
      {Icon && <Icon className="w-3 h-3" />}{dueLabel(days)}
    </span>
  );
}

function Delta({ now, before, suffix }: { now: number; before: number; suffix: string }) {
  if (before <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  const up = pct >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <p className={clsx('text-xs flex items-center gap-1', up ? 'text-emerald-700' : 'text-red-600')}>
      <Icon className="w-3.5 h-3.5" /> {up ? '+' : ''}{pct}% <span className="text-slate-400">{suffix}</span>
    </p>
  );
}

function Tile({ icon: Icon, label, value, sub, tone, onClick, className }: { icon: any; label: string; value: string; sub?: React.ReactNode; tone: string; onClick?: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={clsx('card text-right p-5 hover:shadow-card-hover hover:-translate-y-0.5 transition-all flex flex-col justify-start', className)}>
      <div className="flex items-center gap-2 mb-3">
        <span className={clsx('w-8 h-8 rounded-lg flex items-center justify-center', tone)}><Icon className="w-4 h-4" /></span>
        <span className="text-sm text-slate-600">{label}</span>
      </div>
      <p className="text-2xl font-bold text-slate-900 leading-tight">{value}</p>
      <div className="mt-1 min-h-[16px] text-xs text-slate-400">{sub}</div>
    </button>
  );
}

function Panel({ title, icon: Icon, action, children, className }: { title: string; icon: any; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={clsx('card p-5 min-w-0', className)}>
      <div className="flex items-center justify-between mb-4 gap-2">
        <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Icon className="w-4 h-4 text-slate-400" />{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const MoreLink = ({ to, label = 'הכל' }: { to: string; label?: string }) => (
  <Link to={to} className="text-xs text-primary-600 hover:underline flex items-center gap-0.5">{label}<ChevronLeft className="w-3.5 h-3.5" /></Link>
);

// Hebrew reads '1 לקוחות' as wrong, so a count of one gets its own phrase.
const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-slate-400 text-center py-6">{children}</p>;

function dayLabel(iso: string) {
  const d = new Date(iso);
  return format(d, 'EEEE d/M', { locale: he });
}

const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : '');
function sentWhen(iso: string) {
  return `${relativeDayLabel(iso)} ${format(new Date(iso), 'HH:mm')}`;
}

// One email or promotion that went out: the way from the inbox to the download, step by step.
function RecentSendRow({ x, onOpen }: { x: RecentSend; onOpen: () => void }) {
  const steps = x.kind === 'campaign'
    ? [
        { label: 'נשלחו', value: x.sent, sub: '' },
        { label: 'פתחו את המייל', value: x.opened, sub: pct(x.opened, x.sent) },
        { label: 'הקליקו', value: x.clicked, sub: pct(x.clicked, x.sent) },
        { label: 'הורידו', value: x.downloaded, sub: pct(x.downloaded, x.sent) },
      ]
    : [
        { label: 'פתחו את המייל', value: x.mailOpened, sub: '' },
        { label: 'נכנסו לדף', value: x.visitors, sub: '' },
        { label: 'השאירו פרטים', value: x.signups, sub: pct(x.signups, x.visitors) },
        { label: 'הורידו', value: x.downloaded, sub: pct(x.downloaded, x.signups) },
      ];
  return (
    <button type="button" data-recent-send onClick={onOpen} className="w-full text-right group">
      <span className="flex items-center gap-2 mb-2">
        <span className={clsx('badge flex-shrink-0', x.kind === 'campaign' ? 'bg-primary-50 text-primary-700' : 'bg-amber-50 text-amber-700')}>{x.kind === 'campaign' ? 'דיוור' : 'פרסום'}</span>
        <span className="flex-1 min-w-0 text-sm font-semibold text-slate-900 truncate">{x.name}</span>
        <span className="text-xs text-slate-500 flex-shrink-0">{x.sending ? 'בשליחה' : sentWhen(x.at)}</span>
        <ChevronLeft className="w-4 h-4 text-slate-300 flex-shrink-0" />
      </span>
      <span className="grid grid-cols-4 gap-1.5">
        {steps.map((st) => (
          <span key={st.label} className="rounded-xl bg-slate-50 px-1.5 py-2 text-center">
            <span className="block text-lg font-bold text-slate-900 leading-tight tabular-nums">{st.value}</span>
            <span className="block text-[11px] leading-tight text-slate-500">{st.label}</span>
            {st.sub && <span className="block text-[11px] font-semibold text-primary-700">{st.sub}</span>}
          </span>
        ))}
      </span>
    </button>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const [tableView, setTableView] = useState(false);
  const [allDeadlines, setAllDeadlines] = useState(false);
  const qc = useQueryClient();
  // Hidden unless the owner chose to show it; the choice is saved on the server, so phone and computer agree.
  const { data: moneyPref } = useQuery<{ value: string | null }>({ queryKey: ["setting", MONEY_KEY], queryFn: () => api.get(`/settings/${MONEY_KEY}`).then((r) => r.data) });
  const showMoney = moneyPref?.value === "1";
  const toggleMoney = () => {
    const value = showMoney ? "0" : "1";
    qc.setQueryData(["setting", MONEY_KEY], { value });
    api.put(`/settings/${MONEY_KEY}`, { value }).catch(() => qc.invalidateQueries({ queryKey: ["setting", MONEY_KEY] }));
  };
  const { data: d, isLoading, isError } = useQuery<DashboardData>({
    queryKey: ['dashboard'],
    queryFn: () => api.get('/dashboard').then((r) => r.data),
    refetchInterval: 60_000,
  });

  if (isLoading) {
    return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" /></div>;
  }
  if (isError || !d) return <Empty>לא הצלחנו לטעון את לוח הבקרה. נסו לרענן את הדף.</Empty>;

  const currentIdx = d.revenue.monthly.findIndex((m) => m.current);
  const past12 = d.revenue.monthly.slice(0, currentIdx + 1).map((m) => m.collected);
  const stageMax = Math.max(...d.pipeline.stages.filter((s) => s.key !== 'LOST').map((s) => s.count), 1);
  const clientMax = Math.max(...d.topClients.map((c) => c.paid + c.outstanding), 1);
  const nothingThisMonth = d.revenue.thisMonth === 0 && d.forecast.next30 === 0;
  const shownDeadlines = allDeadlines ? d.deadlines.items : d.deadlines.items.slice(0, DEADLINES_SHOWN);
  const undated = [
    d.deadlines.undatedProjects ? count(d.deadlines.undatedProjects, 'פרויקט אחד', 'פרויקטים') : '',
    d.deadlines.undatedTasks ? count(d.deadlines.undatedTasks, 'משימה אחת', 'משימות') : '',
  ].filter(Boolean).join(', ');

  const money = (n: number) => (showMoney ? ils(n) : HIDDEN);
  const upcomingDays = groupByDay(d.meetings.upcoming || []);
  const nextUp = (d.meetings.upcoming || [])[0];
  const needSummary = d.meetings.needSummary || [];
  const recentSends = d.marketing.recentSends || [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{d.greeting}{d.firstName ? `, ${d.firstName}` : ''}</h1>
          <p className="page-subtitle">{format(new Date(), 'EEEE, d בMMMM yyyy', { locale: he })}{d.attentionTotal > 0 ? ` · ${count(d.attentionTotal, 'דבר אחד מחכה לטיפול', 'דברים מחכים לטיפול')}` : ' · הכל מטופל'}</p>
        </div>
        {/* On a phone these are in the + at the bottom of the screen. */}
        <div className="hidden lg:flex flex-wrap gap-2">
          <button onClick={() => navigate('/clients?new=1')} className="btn-primary text-sm"><Plus className="w-4 h-4" /> לקוח</button>
          <button onClick={() => navigate('/meetings?new=1')} className="btn-primary text-sm"><Plus className="w-4 h-4" /> פגישה</button>
          <button onClick={() => navigate('/quotes?new=1')} className="btn-primary text-sm"><Plus className="w-4 h-4" /> הצעת מחיר</button>
          <button onClick={() => navigate('/marketing/campaigns')} className="btn-primary text-sm"><Mail className="w-4 h-4" /> דיוור</button>
        </div>
      </div>

      {/* What to do now: the next meeting, and meetings that still need a summary. No money here either. */}
      {(nextUp || needSummary.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6">
          {nextUp && (
            <button type="button" data-next-up onClick={() => navigate(nextUp.href)}
              className="rounded-2xl p-5 text-right text-white shadow-card" style={{ background: 'linear-gradient(150deg, #0a1e3c, #13294d)' }}>
              <span className="flex items-center gap-2 mb-2">
                <span className="rounded-full bg-primary-300 px-2.5 py-0.5 text-xs font-bold text-navy-900">{relativeDayLabel(nextUp.date)} · {format(new Date(nextUp.date), 'HH:mm')}</span>
                {startsIn(nextUp.date) && <span className="text-xs text-navy-200">{startsIn(nextUp.date)}</span>}
              </span>
              <span className="block text-lg font-bold leading-snug">{nextUp.title}</span>
              <span className="block text-sm text-navy-200 mt-0.5">{nextUp.detail} · {nextUp.duration} דק׳</span>
              <span className="mt-3 inline-flex items-center gap-1 rounded-xl bg-white/10 px-3 py-1.5 text-sm font-semibold">{nextUp.kind === 'consult' ? 'לפגישות ההקפצה' : 'לכרטיס הלקוח'}<ChevronLeft className="w-4 h-4" /></span>
            </button>
          )}
          {needSummary.length > 0 && (
            <Panel title={`מחכות לסיכום (${d.meetings.needSummaryTotal ?? needSummary.length})`} icon={FileText} action={<MoreLink to="/meetings?pending=1" label="הכל" />}>
              <div data-need-summary className="space-y-1 -mx-1">
                {needSummary.map((m) => (
                  <div key={m.id} className="flex items-center gap-3 p-2 rounded-xl hover:bg-slate-50">
                    <button type="button" onClick={() => navigate(`/clients/${m.clientId}`)} className="flex-1 min-w-0 text-right">
                      <span className="block text-sm font-medium text-slate-800 truncate">{m.name}</span>
                      <span className="block text-xs text-slate-500 truncate">{relativeDayLabel(m.date)} · {m.type}</span>
                    </button>
                    <button type="button" onClick={() => navigate(`/clients/${m.clientId}?summary=${m.id}`)} className="btn-secondary text-xs py-1.5 flex-shrink-0">
                      <FileText className="w-3.5 h-3.5" />לסכם
                    </button>
                  </div>
                ))}
              </div>
            </Panel>
          )}
        </div>
      )}

      {recentSends.length > 0 && (
        <Panel title="מה שיצא לאחרונה" icon={Send} action={<MoreLink to="/marketing/tracking" label="למעקב" />}>
          <div className="space-y-4">
            {recentSends.map((x) => <RecentSendRow key={x.key} x={x} onOpen={() => navigate(x.href)} />)}
          </div>
          <p className="text-xs text-slate-400 mt-4 pt-3 border-t border-slate-100">כל מה שנשלח מופיע כאן יומיים, והמספרים מתעדכנים לבד כל דקה.</p>
        </Panel>
      )}

      {/* The top shows only the coming meetings: the screen may be open in front of other people, so no money here. */}
      <Panel title="פגישות קרובות" icon={Calendar} action={<MoreLink to="/calendar" label="ליומן" />}>
        {upcomingDays.length === 0 ? <Empty>אין פגישות בשבוע הקרוב</Empty> : (
          <div data-dashboard-upcoming className="grid gap-x-8 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
            {upcomingDays.map(([day, items]) => (
              <div key={day}>
                <p className="text-xs font-semibold text-slate-500 mb-1.5">{relativeDayLabel(items[0].date)}</p>
                <div className="space-y-1 -mx-1">
                  {items.map((m) => (
                    <button key={m.key} type="button" data-upcoming-item onClick={() => navigate(m.href)} className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-slate-50 text-right">
                      <span className="text-sm font-bold text-primary-700 tabular-nums w-12 flex-shrink-0">{format(new Date(m.date), 'HH:mm')}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium text-slate-800 truncate">{m.title}</span>
                        <span className="block text-xs text-slate-500 truncate">{m.detail} · {m.duration} דק׳</span>
                      </span>
                      {m.status && CONSULT_STATUS[m.status] && <span className={clsx('badge whitespace-nowrap flex-shrink-0', CONSULT_STATUS[m.status].cls)}>{CONSULT_STATUS[m.status].label}</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-slate-400 mt-4 pt-3 border-t border-slate-100">
          {count(d.meetings.thisMonth, 'פגישה אחת', 'פגישות')} החודש · {d.meetings.lastMonth} בחודש שעבר
          {d.meetings.upcomingTotal > (d.meetings.upcoming || []).length ? ` · ועוד ${d.meetings.upcomingTotal - d.meetings.upcoming.length} השבוע` : ''}
        </p>
      </Panel>

      {/* The work: projects, deadlines, what needs attention */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="פרויקטים פעילים" icon={FolderKanban} action={<MoreLink to="/projects" label={d.projects.count > d.projects.active.length ? `עוד ${d.projects.count - d.projects.active.length}` : 'הכל'} />}>
          {d.projects.active.length === 0 ? <Empty>אין פרויקטים פעילים</Empty> : (
            <>
              <div className="space-y-4">
                {d.projects.active.map((p) => {
                  const pctDone = p.tasksTotal ? Math.round((p.tasksDone / p.tasksTotal) * 100) : 0;
                  return (
                    <button key={p.id} type="button" data-dashboard-project onClick={() => navigate(p.daysLeft === null ? `/clients/${p.client.id}?tab=projects&edit=${p.id}` : `/projects?open=${p.id}`)} className="w-full text-right group">
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 text-sm font-medium text-slate-800 group-hover:text-slate-900 truncate">{p.name}</span>
                        {p.daysLeft !== null
                          ? <DueBadge days={p.daysLeft} />
                          : <span className="badge bg-amber-100 text-amber-800 whitespace-nowrap flex-shrink-0">בלי תאריך סיום</span>}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 break-words">
                        {p.client.fullName}
                        {p.status === 'PLANNING' ? ' · בתכנון' : ''}
                        {p.tasksTotal ? ` · ${p.tasksDone}/${p.tasksTotal} משימות` : ' · אין משימות'}
                        {p.endDate ? ` · יעד ${format(new Date(p.endDate), 'd/M/yy')}` : ''}
                        {showMoney && p.budget ? ` · ${ils(p.budget)}` : ''}
                        {p.behind && <span className="font-medium text-amber-700"> · מאחור בלוח הזמנים</span>}
                      </p>
                      {p.tasksTotal > 0 && <div className="h-2 mt-1.5 rounded-full bg-primary-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${pctDone}%`, background: C_COLLECTED }} /></div>}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-slate-400 mt-4 pt-3 border-t border-slate-100">
                {count(d.projects.count, 'פרויקט אחד', 'פרויקטים')}{d.projects.planning ? ` · ${d.projects.planning} בתכנון` : ''}{showMoney && d.projects.budget ? ` · תקציב כולל ${ils(d.projects.budget)}` : ''}
              </p>
            </>
          )}
        </Panel>

        <Panel title="דדליינים" icon={CalendarClock} action={<MoreLink to="/tasks" label="למשימות" />}>
          {d.deadlines.items.length === 0 ? <Empty>אין דדליינים ב-30 הימים הקרובים</Empty> : (
            <>
              <div className="space-y-1 -mx-1">
                {shownDeadlines.map((x) => (
                  <button key={x.key} type="button" data-dashboard-deadline onClick={() => navigate(x.href)} className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-slate-50 text-right">
                    <span className="w-9 text-center flex-shrink-0">
                      <span className="block text-lg font-bold text-slate-900 leading-none">{format(new Date(x.date), 'd')}</span>
                      <span className="block text-[11px] text-slate-400">{format(new Date(x.date), 'MMM', { locale: he })}</span>
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-medium text-slate-800 truncate">{x.title}</span>
                      <span className="block text-xs text-slate-500 truncate">{DEADLINE_KIND[x.kind]} · {x.who}</span>
                    </span>
                    <DueBadge days={x.daysLeft} />
                  </button>
                ))}
              </div>
              {d.deadlines.items.length > DEADLINES_SHOWN && (
                <button type="button" onClick={() => setAllDeadlines((v) => !v)} className="text-xs text-primary-600 hover:underline mt-2">
                  {allDeadlines ? 'להציג פחות' : `להציג את כל ה-${d.deadlines.items.length}`}
                </button>
              )}
              <p className="text-xs text-slate-400 mt-3 pt-3 border-t border-slate-100">באיחור: {d.deadlines.late} · בשבוע הקרוב: {d.deadlines.week} · עד 30 יום: {d.deadlines.month}</p>
            </>
          )}
          {undated && <p className="text-xs text-slate-500 mt-2">לא מופיעים כאן כי אין להם תאריך: {undated}</p>}
        </Panel>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Panel title="דורש טיפול" icon={AlertTriangle} action={<MoreLink to="/alerts" label={d.attentionTotal > d.attention.length ? `עוד ${d.attentionTotal - d.attention.length}` : 'להתראות'} />}>
          {d.attention.length === 0 ? (
            <div className="text-center py-8">
              <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700">אין כרגע משהו דחוף</p>
              <p className="text-xs text-slate-400">תשלומים, הצעות וחוזים במעקב</p>
            </div>
          ) : (
            <div className="space-y-2 -mx-1">
              {d.attention.map((a, i) => {
                const s = SEVERITY[a.severity];
                return (
                  <button key={i} type="button" onClick={() => navigate(a.href)} className="w-full flex items-start gap-3 p-2.5 rounded-xl hover:bg-slate-50 text-right transition-colors">
                    <span className={clsx('flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-lg flex-shrink-0', s.cls)}>
                      <s.icon className="w-3.5 h-3.5" />{s.label}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-medium text-slate-800 truncate">{a.title}</span>
                      <span className="block text-xs text-slate-500 truncate">{showMoney ? a.detail : a.detail.replace(/₪\s?[\d,.]+|[\d,.]+\s?₪/g, HIDDEN)}</span>
                    </span>
                    {showMoney && a.amount ? <span className="text-sm font-semibold text-slate-900 tabular-nums flex-shrink-0">{ils(a.amount)}</span> : null}
                  </button>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel title="משימות השבוע" icon={CheckCircle2} action={<MoreLink to="/tasks" label="למשימות" />}>
          {d.tasks.week.length === 0 ? <Empty>אין משימות לשבוע הקרוב</Empty> : (
            <div className="space-y-1 -mx-1">
              {d.tasks.week.map((t) => (
                <button key={t.id} type="button" onClick={() => navigate('/tasks')} className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-slate-50 text-right">
                  <CheckCircle2 className="w-4 h-4 text-slate-300 flex-shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-slate-800 truncate">{t.title}</span>
                    <span className="block text-xs text-slate-500 truncate">{t.name}</span>
                  </span>
                  <span className="text-xs text-slate-500 flex-shrink-0">{dayLabel(t.dueDate)}</span>
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-400 mt-4 pt-3 border-t border-slate-100">{count(d.tasks.open, 'משימה פתוחה אחת', 'משימות פתוחות')}{d.tasks.overdue ? ` (${d.tasks.overdue} באיחור)` : ''}</p>
        </Panel>

        <Panel title="לקוחות ודיוור" icon={Users}>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => navigate('/clients')} className="rounded-xl bg-slate-50 p-3 text-right hover:bg-slate-100">
              <p className="text-2xl font-bold text-slate-900">{d.clients.active}</p>
              <p className="text-xs text-slate-500">לקוחות פעילים</p>
              {d.clients.newThisMonth > 0 && <p className="text-[11px] text-emerald-700 mt-0.5">+{d.clients.newThisMonth} החודש</p>}
            </button>
            <button type="button" onClick={() => navigate('/marketing/contacts')} className="rounded-xl bg-slate-50 p-3 text-right hover:bg-slate-100">
              <p className="text-2xl font-bold text-slate-900">{d.marketing.subscribers}</p>
              <p className="text-xs text-slate-500">נרשמים לדיוור</p>
              {d.marketing.newSubscribers > 0 && <p className="text-[11px] text-emerald-700 mt-0.5">+{d.marketing.newSubscribers} ב-30 יום</p>}
            </button>
          </div>
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between text-slate-600"><span>לפי פגישות</span><span className="font-medium text-slate-900">{d.clients.byType.SESSION}</span></div>
            <div className="flex justify-between text-slate-600"><span>ריטיינר חודשי</span><span className="font-medium text-slate-900">{d.clients.byType.RETAINER}</span></div>
            <div className="flex justify-between text-slate-600"><span>פרויקט</span><span className="font-medium text-slate-900">{d.clients.byType.PROJECT}</span></div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100">
            {d.marketing.lastCampaign ? (
              <Link to={`/marketing/campaigns/${d.marketing.lastCampaign.id}/report`} className="flex items-center gap-3 rounded-xl hover:bg-slate-50 -mx-1 p-1.5">
                <MailOpen className="w-4 h-4 text-slate-400 flex-shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-slate-800 truncate">{d.marketing.lastCampaign.name}</span>
                  <span className="block text-xs text-slate-500">נפתח {d.marketing.lastCampaign.openRate}% · הקלקות {d.marketing.lastCampaign.clickRate}%</span>
                </span>
                <ArrowLeft className="w-4 h-4 text-slate-300" />
              </Link>
            ) : (
              <Link to="/marketing/campaigns" className="text-sm text-primary-600 hover:underline flex items-center gap-1"><Mail className="w-4 h-4" /> עוד לא נשלח קמפיין. ליצירת ניוזלטר ראשון</Link>
            )}
          </div>
        </Panel>
      </div>

      {/* Money: at the bottom, hidden until the owner asks to see it. The choice is saved in the system. */}
      <section data-money-section className="space-y-4 pt-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2"><Wallet className="w-5 h-5 text-slate-400" />נתונים כספיים</h2>
          <button type="button" data-toggle-money onClick={() => toggleMoney()} aria-pressed={showMoney}
            className={clsx('text-sm flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-colors', showMoney ? 'border-slate-200 text-slate-600 hover:bg-slate-50' : 'border-primary-200 bg-primary-50 text-primary-700 hover:bg-primary-100')}>
            {showMoney ? <><EyeOff className="w-4 h-4" /> הסתר נתונים כספיים</> : <><Eye className="w-4 h-4" /> הצג נתונים כספיים</>}
          </button>
        </div>

        {!showMoney ? (
          <button type="button" onClick={() => toggleMoney()} className="card w-full p-6 text-center hover:shadow-card-hover transition-all">
            <EyeOff className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700">הנתונים הכספיים מוסתרים</p>
            <p className="text-xs text-slate-400 mt-1">הכנסות, גבייה, כסף בעבודה וגבייה צפויה. לחיצה כאן או על העין מציגה אותם.</p>
          </button>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <button type="button" onClick={() => navigate('/accounting')} className="card col-span-2 lg:col-span-1 p-5 text-right hover:shadow-card-hover transition-all flex flex-col">
                <div className="flex items-center gap-2 mb-3">
                  <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-emerald-50 text-emerald-700"><Wallet className="w-4 h-4" /></span>
                  <span className="text-sm text-slate-600">הכנסות החודש</span>
                </div>
                <p data-dashboard-income className="text-2xl font-bold text-slate-900 tracking-tight leading-tight">{money(d.revenue.thisMonth)}</p>
                <div className="mt-1.5 space-y-1">
                  <Delta now={d.revenue.thisMonth} before={d.revenue.lastMonthToDate} suffix="מול התקופה המקבילה בחודש שעבר" />
                  <p className="text-xs text-slate-500">מתחילת השנה <strong className="text-slate-800">{money(d.revenue.ytd)}</strong>
                    {d.revenue.lastYtd > 0 && <span className="text-slate-400"> · אשתקד {money(d.revenue.lastYtd)}</span>}
                  </p>
                </div>
                <div className="mt-auto pt-3">
                  <Sparkline values={past12} currentIndex={currentIdx} w={300} h={56} className="w-full h-auto" />
                </div>
              </button>
              <Tile icon={AlertTriangle} label="לגבייה" value={money(d.receivables.outstanding)} tone="bg-red-50 text-red-600"
                onClick={() => navigate('/payments')}
                sub={d.receivables.overdueAmount > 0
                  ? <span className="text-red-600 font-medium">{money(d.receivables.overdueAmount)} באיחור</span>
                  : d.receivables.clientsOwing ? count(d.receivables.clientsOwing, 'לקוח אחד', 'לקוחות') : 'אין חובות פתוחים'} />
              <Tile icon={CalendarClock} label="צפוי ב-30 יום" value={money(d.forecast.next30)} tone="bg-primary-50 text-primary-700"
                onClick={() => navigate('/payments')} sub={d.forecast.items.length ? count(d.forecast.items.length, 'תשלום אחד מתוכנן', 'תשלומים מתוכננים') : 'אין תשלומים מתוכננים'} />
              <Tile icon={Repeat} label="הכנסה חודשית קבועה" value={money(d.mrr.amount)} tone="bg-navy-50 text-navy-700"
                onClick={() => navigate('/clients')} sub={d.mrr.clients ? count(d.mrr.clients, 'לקוח ריטיינר אחד', 'לקוחות ריטיינר') : 'עדיין אין לקוחות ריטיינר'} />
              <Tile icon={Target} label="פוטנציאל מכירות" value={money(d.pipeline.openLeadsValue + d.pipeline.openQuotesValue)} tone="bg-blue-50 text-blue-700"
                onClick={() => navigate('/leads')} sub={`${count(d.pipeline.openLeadsCount, 'ליד אחד', 'לידים')} · ${count(d.pipeline.openQuotesCount, 'הצעה פתוחה אחת', 'הצעות פתוחות')}`} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Panel title="הכנסות לפי חודש" icon={BarChart3} className="lg:col-span-2"
                action={
                  <div className="flex items-center gap-4">
                    <Legend items={[{ color: C_COLLECTED, label: 'נגבה' }, { color: C_EXPECTED, label: 'צפוי (תשלומים מתוכננים)' }]} />
                    <button onClick={() => setTableView((v) => !v)} className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1" title={tableView ? 'הצגה כגרף' : 'הצגה כטבלה'}>
                      {tableView ? <BarChart3 className="w-4 h-4" /> : <Table2 className="w-4 h-4" />}
                    </button>
                  </div>
                }>
                {tableView ? <div className="max-h-64 overflow-y-auto"><RevenueTable data={d.revenue.monthly} /></div> : <RevenueChart data={d.revenue.monthly} />}
                {nothingThisMonth && d.revenue.ytd > 0 && <p className="text-xs text-slate-400 mt-2">החודש עוד לא נכנסו תשלומים ואין תשלומים מתוכננים. כדאי לתזמן גבייה בכרטיסי הלקוחות.</p>}
              </Panel>

              <Panel title="כסף בעבודה" icon={Briefcase} action={<MoreLink to="/payments" label="לתשלומים" />}>
                {d.moneyInWork.clients.length === 0 ? <Empty>אין כרגע כסף פתוח בעבודה</Empty> : (
                  <>
                    <p data-money-in-work className="text-3xl font-bold text-slate-900 tracking-tight">{money(d.moneyInWork.total)}</p>
                    <div className="mt-2">
                      <StackedHBar max={d.moneyInWork.total} parts={[{ value: d.moneyInWork.paid, color: C_COLLECTED }, { value: d.moneyInWork.owed, color: C_EXPECTED }, { value: d.moneyInWork.notCharged, color: C_NOT_CHARGED }]} />
                    </div>
                    <div className="mt-2">
                      <Legend items={[{ color: C_COLLECTED, label: `שולם ${money(d.moneyInWork.paid)}` }, { color: C_EXPECTED, label: `לגבייה ${money(d.moneyInWork.owed)}` }, { color: C_NOT_CHARGED, label: `עוד לא חויב ${money(d.moneyInWork.notCharged)}` }]} />
                    </div>
                    <div className="mt-3 space-y-1 -mx-1">
                      {d.moneyInWork.clients.slice(0, IN_WORK_SHOWN).map((c) => (
                        <button key={c.id} type="button" data-in-work-client onClick={() => navigate(`/clients/${c.id}?tab=payments`)} className="w-full flex items-baseline justify-between gap-3 p-1.5 rounded-lg hover:bg-slate-50 text-right">
                          <span className="min-w-0 text-sm text-slate-800 truncate">{c.name}</span>
                          <span className="text-xs text-slate-500 flex-shrink-0 tabular-nums">נשאר <strong className="text-sm text-slate-900">{money(c.owed + c.notCharged)}</strong> מתוך {money(c.total)}</span>
                        </button>
                      ))}
                    </div>
                    {d.moneyInWork.clients.length > IN_WORK_SHOWN && <p className="text-xs text-slate-400 mt-2">ועוד {count(d.moneyInWork.clients.length - IN_WORK_SHOWN, 'לקוח אחד', 'לקוחות')}</p>}
                  </>
                )}
              </Panel>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Panel title="משפך מכירות" icon={Target} action={<MoreLink to="/leads" label="ללידים" />}>
                {d.pipeline.stages.every((s) => s.count === 0) ? (
                  <Empty>עדיין אין לידים. הוסיפו לידים כדי לראות את המשפך.</Empty>
                ) : (
                  <>
                    <div className="space-y-3">
                      {d.pipeline.stages.filter((s) => s.key !== 'LOST').map((s) => (
                        <HBar key={s.key} label={s.label} value={s.count} max={stageMax} right={`${s.count}`} sub={s.value ? ils(s.value) : undefined} onClick={() => navigate('/leads')} />
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-3 mt-5 pt-4 border-t border-slate-100">
                      <div><p className="text-xs text-slate-500">אחוז סגירה</p><p className="text-lg font-bold text-slate-900">{d.pipeline.winRate !== null ? `${d.pipeline.winRate}%` : '—'}</p></div>
                      <div><p className="text-xs text-slate-500">הצעות שאושרו</p><p className="text-lg font-bold text-slate-900">{d.pipeline.quoteAcceptance !== null ? `${d.pipeline.quoteAcceptance}%` : '—'}</p></div>
                    </div>
                  </>
                )}
              </Panel>

              <Panel title="לקוחות מובילים" icon={Users} action={<Legend items={[{ color: C_COLLECTED, label: 'שולם' }, { color: C_EXPECTED, label: 'יתרה' }]} />}>
                {d.topClients.length === 0 ? <Empty>עדיין אין תשלומים מלקוחות</Empty> : (
                  <div className="space-y-4">
                    {d.topClients.map((c) => (
                      <button key={c.id} type="button" onClick={() => navigate(`/clients/${c.id}`)} className="w-full text-right group">
                        <div className="flex items-baseline justify-between gap-3 mb-1">
                          <span className="text-sm text-slate-700 group-hover:text-slate-900 truncate">{c.name}</span>
                          <span className="text-sm font-semibold text-slate-900 tabular-nums">{ils(c.paid)}{c.outstanding > 0 && <span className="text-xs font-normal text-slate-500"> + {ils(c.outstanding)} פתוח</span>}</span>
                        </div>
                        <StackedHBar max={clientMax} parts={[{ value: c.paid, color: C_COLLECTED }, { value: c.outstanding, color: C_EXPECTED }]} />
                      </button>
                    ))}
                  </div>
                )}
              </Panel>

              <Panel title="גבייה צפויה" icon={CalendarClock} action={<MoreLink to="/payments" label="לתשלומים" />}>
                {d.forecast.items.length === 0 ? (
                  <Empty>אין תשלומים מתוכננים ל-30 הימים הקרובים. אפשר לתזמן תשלום עתידי בכרטיס הלקוח ← תשלומים.</Empty>
                ) : (
                  <div className="space-y-1 -mx-1">
                    {d.forecast.items.map((f) => (
                      <button key={f.id} type="button" onClick={() => navigate(`/clients/${f.clientId}`)} className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-slate-50 text-right">
                        <span className="w-10 text-center flex-shrink-0">
                          <span className="block text-lg font-bold text-slate-900 leading-none">{format(new Date(f.date), 'd')}</span>
                          <span className="block text-[11px] text-slate-400">{format(new Date(f.date), 'MMM', { locale: he })}</span>
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-medium text-slate-800 truncate">{f.name}</span>
                          {f.note && <span className="block text-xs text-slate-400 truncate">{f.note}</span>}
                        </span>
                        <span className="text-sm font-semibold text-slate-900 tabular-nums">{ils(f.amount)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </Panel>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
