// שיתופי פעולה: where nonprofit managers are before they reach me, the people there,
// and what to do next with each. Three views: what to do now, the people, the map of fields.
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { Handshake, Plus, Star, Search, Loader2, AlarmClock, Snowflake, ArrowLeftRight, Map, Users, Pencil, Trash2, X, ChevronLeft } from 'lucide-react';
import api from '../../services/api';
import { useLinkFlag } from '../../hooks/useLinkFlag';
import PartnerModal from './PartnerModal';
import { Category, Deal, Partner, STAGES, Stage, daysFrom, dealKindLabel, kindOf, money, stageOf, whenLabel } from './shared';

type Tab = 'now' | 'people' | 'map';
interface Overview {
  stages: Record<Stage, number>; total: number; due: Partner[]; quiet: Partner[]; hotNotContacted: Partner[];
  myPromises: Deal[]; theirPromises: Deal[]; money: { iOwe: number; owedToMe: number }; referredClients: number; quietDays: number;
}

export default function PartnersPage() {
  const [tab, setTab] = useState<Tab>('now');
  const [adding, setAdding] = useLinkFlag('new');
  const [addIn, setAddIn] = useState<string | undefined>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['partners'] });

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      <div className="page-header">
        <div>
          <h1 className="page-title">שיתופי פעולה</h1>
          <p className="page-subtitle">מי פוגש את מנהלי העמותות לפניי, מה דיברנו ומה סיכמנו</p>
        </div>
        <button className="btn-primary" onClick={() => { setAddIn(undefined); setAdding(true); }} data-new-partner><Plus className="w-4 h-4" />איש קשר</button>
      </div>
      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        <button className={clsx('chip', tab === 'now' && 'chip-on')} onClick={() => setTab('now')}><AlarmClock className="w-4 h-4" />מה עכשיו</button>
        <button className={clsx('chip', tab === 'people' && 'chip-on')} onClick={() => setTab('people')} data-tab="people"><Users className="w-4 h-4" />אנשים</button>
        <button className={clsx('chip', tab === 'map' && 'chip-on')} onClick={() => setTab('map')} data-tab="map"><Map className="w-4 h-4" />מפת תחומים</button>
      </div>
      {tab === 'now' ? <NowTab onPeople={() => setTab('people')} /> : tab === 'people' ? <PeopleTab /> : <MapTab onAdd={(id) => { setAddIn(id); setAdding(true); }} />}
      {adding && (
        <PartnerModal categoryId={addIn} onClose={() => setAdding(false)}
          onSaved={(p) => { setAdding(false); refresh(); navigate(`/partners/${p.id}`); }} />
      )}
    </div>
  );
}

// ── What to do now ──────────────────────────────────────────────────────────
function NowTab({ onPeople }: { onPeople: () => void }) {
  const { data: o, isLoading } = useQuery<Overview>({ queryKey: ['partners', 'overview'], queryFn: () => api.get('/partners/overview').then((r) => r.data) });
  if (isLoading || !o) return <Spinner />;
  const nothing = !o.due.length && !o.quiet.length && !o.hotNotContacted.length && !o.myPromises.length && !o.theirPromises.length;
  return (
    <div className="space-y-4">
      {/* The funnel: how many at each stage. */}
      <div className="card p-4">
        <div className="grid grid-cols-5 gap-1 text-center">
          {STAGES.slice(0, 5).map((s) => (
            <button key={s.key} onClick={onPeople} className="rounded-xl py-2 hover:bg-slate-50">
              <span className="block text-2xl font-bold text-slate-900">{o.stages[s.key]}</span>
              <span className="block text-[11px] leading-tight text-slate-500">{s.label}</span>
            </button>
          ))}
        </div>
        {(o.money.iOwe > 0 || o.money.owedToMe > 0 || o.referredClients > 0) && (
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-sm">
            {o.referredClients > 0 && <span className="text-slate-600">לקוחות שהגיעו משיתופים: <b className="text-emerald-700">{o.referredClients}</b></span>}
            {o.money.owedToMe > 0 && <span className="text-slate-600">מגיע לי: <b className="text-emerald-700">{money(o.money.owedToMe)}</b></span>}
            {o.money.iOwe > 0 && <span className="text-slate-600">אני צריך לשלם: <b className="text-red-600">{money(o.money.iOwe)}</b></span>}
          </div>
        )}
      </div>

      {o.total === 0 && (
        <div className="card p-6 text-center">
          <Handshake className="mx-auto mb-3 h-10 w-10 text-primary-500" />
          <p className="font-semibold text-slate-900">מתחילים מהמפה</p>
          <p className="mt-1 text-sm text-slate-500">ב"מפת תחומים" יש רשימה של המקומות שבהם מנהלי עמותות נמצאים לפני שהם מגיעים אליך. בכל תחום רושמים שמות של אנשים, ומכאן עוקבים: למי פנית, מה אמרו ומה סיכמתם.</p>
        </div>
      )}

      {o.due.length > 0 && (
        <Section icon={AlarmClock} title="לחזור אליהם" tone="text-red-600">
          {o.due.map((p) => <PersonRow key={p.id} p={p} line={<span className={clsx(daysFrom(p.nextDate!) < 0 ? 'text-red-600 font-semibold' : 'text-amber-700 font-semibold')}>{whenLabel(p.nextDate!)}{p.nextStep ? ` · ${p.nextStep}` : ''}</span>} />)}
        </Section>
      )}
      {o.hotNotContacted.length > 0 && (
        <Section icon={Star} title="שמתי עליהם יד, עוד לא פניתי" tone="text-amber-600">
          {o.hotNotContacted.map((p) => <PersonRow key={p.id} p={p} line={<span className="text-slate-500">{p.category?.name || p.role || 'בלי תחום'}</span>} />)}
        </Section>
      )}
      {(o.myPromises.length > 0 || o.theirPromises.length > 0) && (
        <Section icon={ArrowLeftRight} title="מה סוכם ועוד לא בוצע">
          {o.myPromises.map((d) => <DealRow key={d.id} d={d} />)}
          {o.theirPromises.map((d) => <DealRow key={d.id} d={d} />)}
        </Section>
      )}
      {o.quiet.length > 0 && (
        <Section icon={Snowflake} title={`לא דיברנו יותר מ-${o.quietDays} יום`} tone="text-sky-600">
          {o.quiet.map((p) => <PersonRow key={p.id} p={p} line={<span className="text-slate-500">שיחה אחרונה: {p.lastContactAt ? whenLabel(p.lastContactAt) : 'אין'}</span>} />)}
        </Section>
      )}
      {nothing && o.total > 0 && <p className="text-center text-sm text-slate-500 py-6">אין כרגע משהו דחוף. כדאי לקבוע לכל שותף "צעד הבא" עם תאריך, והוא יופיע כאן בזמן.</p>}
      <p className="text-xs text-slate-500">אפשר גם בוואטסאפ לעוזר: "דיברתי עם דני רואה החשבון, הוא מוכן להפנות, לחזור אליו ביום ראשון", "סיכמתי עם מירב שאפרסם אותה בסטטוס", "את מי אני צריך לפנות השבוע?".</p>
    </div>
  );
}

function Section({ icon: Icon, title, tone, children }: { icon: any; title: string; tone?: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className={clsx('mb-1.5 flex items-center gap-1.5 text-sm font-bold', tone || 'text-slate-600')}><Icon className="w-4 h-4" />{title}</h2>
      <div className="card divide-y divide-slate-100 p-0">{children}</div>
    </section>
  );
}

function PersonRow({ p, line }: { p: Partner; line: React.ReactNode }) {
  return (
    <Link to={`/partners/${p.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50" data-partner-row>
      <Avatar p={p} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-slate-900">{p.name}{p.org ? <span className="font-normal text-slate-500"> · {p.org}</span> : null}</p>
        <p className="truncate text-xs">{line}</p>
      </div>
      <ChevronLeft className="w-4 h-4 text-slate-300" />
    </Link>
  );
}

function DealRow({ d }: { d: Deal }) {
  const mine = d.side === 'ME';
  return (
    <Link to={`/partners/${d.partner?.id}`} className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50">
      <span className={clsx('mt-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold', mine ? 'bg-primary-50 text-primary-700' : 'bg-emerald-50 text-emerald-700')}>{mine ? 'עליי' : 'עליו'}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-slate-800">{d.text}{d.amount ? <b> · {money(d.amount)}</b> : null}</p>
        <p className="text-xs text-slate-500">{d.partner?.name} · {dealKindLabel(d.kind)}{d.dueDate ? ` · ${whenLabel(d.dueDate)}` : ''}</p>
      </div>
    </Link>
  );
}

export function Avatar({ p }: { p: Partner }) {
  const s = stageOf(p.stage);
  return (
    <span className={clsx('relative grid h-10 w-10 flex-shrink-0 place-items-center rounded-full text-sm font-bold', s.cls)}>
      {p.name.trim().slice(0, 1)}
      {p.hot && <Star className="absolute -top-1 -left-1 h-4 w-4 fill-amber-400 text-amber-500" />}
    </span>
  );
}

// ── The people ──────────────────────────────────────────────────────────────
function PeopleTab() {
  const { data: list = [], isLoading } = useQuery<Partner[]>({ queryKey: ['partners', 'list'], queryFn: () => api.get('/partners').then((r) => r.data) });
  const { data: cats = [] } = useQuery<Category[]>({ queryKey: ['partner-categories'], queryFn: () => api.get('/partners/categories').then((r) => r.data) });
  const [stage, setStage] = useState<Stage | 'ALL' | 'OPEN'>('OPEN');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return list.filter((p) =>
      (stage === 'ALL' || (stage === 'OPEN' ? !['DECLINED', 'PAUSED'].includes(p.stage) : p.stage === stage)) &&
      (!cat || p.categoryId === cat) &&
      (!t || [p.name, p.org, p.role, p.category?.name, p.phone].some((v) => v?.toLowerCase().includes(t))));
  }, [list, stage, cat, q]);
  const count = (s: Stage) => list.filter((p) => p.stage === s).length;
  if (isLoading) return <Spinner />;
  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input className="input pr-9" placeholder="חיפוש לפי שם, ארגון, תחום..." value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:px-0">
        <button className={clsx('chip', stage === 'OPEN' && 'chip-on')} onClick={() => setStage('OPEN')}>בתהליך</button>
        {STAGES.map((s) => (
          <button key={s.key} className={clsx('chip whitespace-nowrap', stage === s.key && 'chip-on')} onClick={() => setStage(s.key)}>
            {s.label}{count(s.key) ? <span className="chip-count">{count(s.key)}</span> : null}
          </button>
        ))}
        <button className={clsx('chip', stage === 'ALL' && 'chip-on')} onClick={() => setStage('ALL')}>הכול</button>
      </div>
      <select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>
        <option value="">כל התחומים</option>
        {cats.map((c) => <option key={c.id} value={c.id}>{c.name}{c.count ? ` (${c.count})` : ''}</option>)}
      </select>
      {shown.length === 0 ? (
        <div className="card py-12 text-center text-slate-400"><Users className="mx-auto mb-2 h-9 w-9 opacity-40" /><p>{list.length ? 'אין אנשים שמתאימים לסינון' : 'עוד אין אנשים ברשימה'}</p></div>
      ) : (
        <div className="card divide-y divide-slate-100 p-0">
          {shown.map((p) => {
            const last = p.activities?.[0];
            const s = stageOf(p.stage);
            return (
              <Link key={p.id} to={`/partners/${p.id}`} className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50" data-partner-row>
                <Avatar p={p} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate font-semibold text-slate-900">{p.name}</p>
                    <span className={clsx('flex-shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', s.cls)}>{s.label}</span>
                  </div>
                  <p className="truncate text-xs text-slate-500">{[p.role, p.org, p.category?.name].filter(Boolean).join(' · ') || 'בלי פרטים'}</p>
                  {p.nextDate ? (
                    <p className={clsx('mt-0.5 truncate text-xs font-semibold', daysFrom(p.nextDate) < 0 ? 'text-red-600' : daysFrom(p.nextDate) === 0 ? 'text-amber-700' : 'text-slate-600')}>
                      {whenLabel(p.nextDate)}: {p.nextStep || 'לחזור אליו'}
                    </p>
                  ) : last ? (
                    <p className="mt-0.5 truncate text-xs text-slate-500">{kindOf(last.kind).label} {whenLabel(last.at)}: {last.text}</p>
                  ) : null}
                </div>
                {(p._count?.deals || 0) > 0 && <span className="mt-1 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">{p._count!.deals} פתוח</span>}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── The map of where clients are ────────────────────────────────────────────
function MapTab({ onAdd }: { onAdd: (categoryId: string) => void }) {
  const qc = useQueryClient();
  const { data: cats = [], isLoading } = useQuery<Category[]>({ queryKey: ['partner-categories'], queryFn: () => api.get('/partners/categories').then((r) => r.data) });
  const [edit, setEdit] = useState<Category | 'new' | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['partner-categories'] }); qc.invalidateQueries({ queryKey: ['partners'] }); };
  if (isLoading) return <Spinner />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">איפה מנהלי עמותות נמצאים לפני שהם מגיעים אליך. בכל תחום רושמים אנשים ספציפיים ופונים אליהם. אפשר לשנות, למחוק ולהוסיף תחומים.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {cats.map((c) => (
          <div key={c.id} className="card p-4" data-category>
            <div className="flex items-start gap-2">
              <h3 className="flex-1 font-bold text-slate-900">{c.name}</h3>
              <button className="p-1 text-slate-400 hover:text-primary-600" onClick={() => setEdit(c)} aria-label="עריכה"><Pencil className="w-4 h-4" /></button>
            </div>
            {c.why && <p className="mt-1 text-sm text-slate-600">{c.why}</p>}
            <div className="mt-3 flex items-center gap-3 text-xs">
              <span className={clsx('font-semibold', c.count ? 'text-slate-700' : 'text-slate-400')}>{c.count ? `${c.count} אנשים` : 'עוד אין אנשים'}{c.live ? ` · ${c.live} בקשר` : ''}</span>
              <button className="mr-auto flex items-center gap-1 font-semibold text-primary-700" onClick={() => onAdd(c.id)} data-add-in={c.id}><Plus className="w-3.5 h-3.5" />איש קשר</button>
            </div>
          </div>
        ))}
        <button className="card flex items-center justify-center gap-2 border-dashed p-4 font-semibold text-primary-700" onClick={() => setEdit('new')}><Plus className="w-4 h-4" />תחום חדש</button>
      </div>
      {edit && <CategoryModal cat={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
    </div>
  );
}

function CategoryModal({ cat, onClose, onSaved }: { cat?: Category; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: cat?.name || '', why: cat?.why || '', pitch: cat?.pitch || '' });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) return toast.error('חסר שם לתחום');
    setBusy(true);
    try {
      if (cat) await api.put(`/partners/categories/${cat.id}`, f); else await api.post('/partners/categories', f);
      onSaved();
    } catch (err: any) { toast.error(err?.response?.data?.error || 'שגיאה'); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!cat || !confirm(`למחוק את התחום "${cat.name}"? האנשים שבו יישארו ברשימה, בלי תחום.`)) return;
    await api.delete(`/partners/categories/${cat.id}`);
    onSaved();
  };
  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal animate-fade-in">
        <div className="modal-header">
          <h2 className="font-semibold text-slate-900">{cat ? 'עריכת תחום' : 'תחום חדש'}</h2>
          <button onClick={onClose} className="btn-ghost p-1.5 rounded-lg"><X className="w-4 h-4" /></button>
        </div>
        <form onSubmit={save} className="p-6 space-y-4">
          <div><label className="label">שם התחום *</label><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="לדוגמה: רואי חשבון לעמותות" /></div>
          <div><label className="label">למה הם פוגשים את הלקוחות שלי</label><textarea className="input min-h-[70px] resize-none" value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} /></div>
          <div>
            <label className="label">נוסח פנייה (וואטסאפ)</label>
            <textarea className="input min-h-[110px] resize-none" value={f.pitch} onChange={(e) => setF({ ...f, pitch: e.target.value })} />
            <p className="mt-1 text-xs text-slate-500">{'{שם}'} יוחלף בשם הפרטי של האדם.</p>
          </div>
          <div className="flex gap-3 pt-2">
            <button type="submit" disabled={busy} className="btn-primary flex-1 justify-center py-2.5">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'שמירה'}</button>
            {cat && <button type="button" onClick={remove} className="btn-secondary px-4 text-red-600"><Trash2 className="w-4 h-4" /></button>}
          </div>
        </form>
      </div>
    </div>
  );
}

const Spinner = () => <div className="flex justify-center py-14"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>;
