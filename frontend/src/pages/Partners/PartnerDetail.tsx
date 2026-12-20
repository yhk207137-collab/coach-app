// One partner: how to reach him, where we are, what to do next, what was said, what was agreed,
// and which clients came through him.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { ArrowRight, Phone, Mail, Pencil, Trash2, Loader2, Star, Check, Plus, Send, CalendarClock, UserPlus, X } from 'lucide-react';
import api from '../../services/api';
import PartnerModal from './PartnerModal';
import { Avatar } from './index';
import { ACTIVITY_KINDS, DEAL_KINDS, Deal, Partner, STAGES, Stage, dateInput, daysFrom, dealKindLabel, kindOf, money, shortDate, stageOf, waLink, whenLabel } from './shared';

const inDays = (n: number) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d);
};
const QUICK = [{ n: 1, label: 'מחר' }, { n: 3, label: '3 ימים' }, { n: 7, label: 'שבוע' }, { n: 14, label: 'שבועיים' }, { n: 30, label: 'חודש' }];

export default function PartnerDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: p, isLoading } = useQuery<Partner>({ queryKey: ['partners', 'one', id], queryFn: () => api.get(`/partners/${id}`).then((r) => r.data) });
  const [editing, setEditing] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['partners'] });

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>;
  if (!p) return <p className="py-16 text-center text-slate-500">לא נמצא. <Link className="text-primary-700 underline" to="/partners">חזרה לשיתופי פעולה</Link></p>;

  const update = async (data: Record<string, any>, msg?: string) => {
    try { await api.put(`/partners/${p.id}`, data); refresh(); if (msg) toast.success(msg); } catch { toast.error('שגיאה בשמירה'); }
  };
  const remove = async () => {
    if (!confirm(`למחוק את ${p.name} עם כל השיחות וההסכמות?`)) return;
    await api.delete(`/partners/${p.id}`);
    refresh();
    navigate('/partners');
  };
  // Approaching on WhatsApp with the message of his field; the contact is written down by itself.
  const approach = async () => {
    if (!p.phone) return toast.error('אין לו מספר טלפון. אפשר להוסיף בעריכה');
    window.open(waLink(p.phone, p.pitch), '_blank');
    if (p.stage === 'TARGET') {
      await api.post(`/partners/${p.id}/activities`, { kind: 'WHATSAPP', text: 'פניתי בוואטסאפ עם הצעה לשיתוף פעולה', nextStep: 'לבדוק אם ענה', nextDate: inDays(3) });
      refresh();
      toast.success('נרשם: פניתי. תזכורת לבדוק תשובה בעוד 3 ימים');
    }
  };

  const s = stageOf(p.stage);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to="/partners" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-primary-700"><ArrowRight className="w-4 h-4" />שיתופי פעולה</Link>

      {/* Who */}
      <div className="card p-4">
        <div className="flex items-start gap-3">
          <Avatar p={p} />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-slate-900">{p.name}</h1>
            <p className="text-sm text-slate-500">{[p.role, p.org, p.category?.name].filter(Boolean).join(' · ') || 'בלי פרטים'}</p>
            {p.source && <p className="mt-0.5 text-xs text-slate-400">הגעתי אליו: {p.source}</p>}
          </div>
          <button onClick={() => update({ hot: !p.hot }, p.hot ? 'הוסר הסימון' : 'סומן כחשוב')} className="p-1.5" aria-label="חשוב" data-hot>
            <Star className={clsx('w-5 h-5', p.hot ? 'fill-amber-400 text-amber-500' : 'text-slate-300')} />
          </button>
          <button onClick={() => setEditing(true)} className="p-1.5 text-slate-400 hover:text-primary-600" aria-label="עריכה"><Pencil className="w-4 h-4" /></button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button onClick={approach} className="btn-primary justify-center text-sm" data-approach><Send className="w-4 h-4" />{p.stage === 'TARGET' ? 'לפנות' : 'וואטסאפ'}</button>
          <a href={p.phone ? `tel:${p.phone}` : undefined} onClick={(e) => !p.phone && (e.preventDefault(), toast.error('אין מספר טלפון'))} className="btn-secondary justify-center text-sm"><Phone className="w-4 h-4" />חיוג</a>
          <a href={p.email ? `mailto:${p.email}` : undefined} onClick={(e) => !p.email && (e.preventDefault(), toast.error('אין כתובת מייל'))} className="btn-secondary justify-center text-sm"><Mail className="w-4 h-4" />מייל</a>
        </div>
        {p.notes && <p className="mt-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{p.notes}</p>}
      </div>

      {/* Where we are */}
      <div>
        <p className="mb-1.5 text-sm font-bold text-slate-600">איפה אנחנו <span className="font-normal text-slate-400">· {s.hint}</span></p>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:px-0" data-stages>
          {STAGES.map((x) => (
            <button key={x.key} onClick={() => x.key !== p.stage && update({ stage: x.key }, `עודכן: ${x.label}`)}
              className={clsx('whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors', x.key === p.stage ? `${x.cls} border-transparent ring-2 ring-offset-1 ring-slate-300` : 'border-slate-200 bg-white text-slate-500')}>
              {x.label}
            </button>
          ))}
        </div>
      </div>

      <NextStep p={p} onSave={(d) => update(d, 'נשמר')} />
      <LogForm p={p} onSaved={refresh} />
      <Deals p={p} onChange={refresh} />
      <Referrals p={p} onChange={refresh} />
      <Timeline p={p} onChange={refresh} />

      <button onClick={remove} className="flex items-center gap-1.5 text-sm text-red-500 hover:underline"><Trash2 className="w-4 h-4" />מחיקה מהרשימה</button>
      {editing && <PartnerModal partner={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
    </div>
  );
}

// ── The next step ───────────────────────────────────────────────────────────
function NextStep({ p, onSave }: { p: Partner; onSave: (d: Record<string, any>) => void }) {
  const [step, setStep] = useState(p.nextStep || '');
  const [day, setDay] = useState(dateInput(p.nextDate));
  useEffect(() => { setStep(p.nextStep || ''); setDay(dateInput(p.nextDate)); }, [p.nextStep, p.nextDate]);
  const changed = step !== (p.nextStep || '') || day !== dateInput(p.nextDate);
  const late = p.nextDate && daysFrom(p.nextDate) < 0;
  return (
    <div className={clsx('card p-4', late && 'border-red-200 bg-red-50/40')} data-next>
      <p className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-700"><CalendarClock className="w-4 h-4" />הצעד הבא
        {p.nextDate && <span className={clsx('font-semibold', late ? 'text-red-600' : 'text-slate-500')}>· {whenLabel(p.nextDate)}</span>}</p>
      <input className="input" value={step} onChange={(e) => setStep(e.target.value)} placeholder="לדוגמה: להתקשר ולקבוע פגישה" />
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {QUICK.map((q) => (
          <button key={q.n} type="button" onClick={() => setDay(inDays(q.n))} className={clsx('chip text-xs', day === inDays(q.n) && 'chip-on')}>{q.label}</button>
        ))}
        <input type="date" className="input w-auto py-1.5 text-sm" value={day} onChange={(e) => setDay(e.target.value)} />
      </div>
      <div className="mt-3 flex gap-2">
        <button disabled={!changed} className="btn-primary text-sm" onClick={() => onSave({ nextStep: step, nextDate: day || null })}>שמירה</button>
        {(p.nextStep || p.nextDate) && <button className="btn-secondary text-sm" onClick={() => onSave({ nextStep: '', nextDate: null })}><Check className="w-4 h-4" />בוצע, אין צעד הבא</button>}
      </div>
    </div>
  );
}

// ── What was said ───────────────────────────────────────────────────────────
function LogForm({ p, onSaved }: { p: Partner; onSaved: () => void }) {
  const [kind, setKind] = useState('CALL');
  const [text, setText] = useState('');
  const [next, setNext] = useState('');
  const [nextDay, setNextDay] = useState('');
  const [stage, setStage] = useState<Stage | ''>('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!text.trim()) return toast.error('מה היה בשיחה?');
    setBusy(true);
    try {
      await api.post(`/partners/${p.id}/activities`, { kind, text, ...(next || nextDay ? { nextStep: next, nextDate: nextDay || null } : {}), ...(stage ? { stage } : {}) });
      setText(''); setNext(''); setNextDay(''); setStage('');
      toast.success('נרשם');
      onSaved();
    } catch { toast.error('שגיאה בשמירה'); } finally { setBusy(false); }
  };
  return (
    <div className="card p-4" data-log>
      <p className="mb-2 text-sm font-bold text-slate-700">מה היה עכשיו?</p>
      <div className="mb-2 flex gap-1.5 overflow-x-auto no-scrollbar">
        {ACTIVITY_KINDS.map((k) => (
          <button key={k.key} type="button" onClick={() => setKind(k.key)} className={clsx('chip text-xs', kind === k.key && 'chip-on')}><k.icon className="w-3.5 h-3.5" />{k.label}</button>
        ))}
      </div>
      <textarea className="input min-h-[90px] resize-none" value={text} onChange={(e) => setText(e.target.value)} placeholder="מה הוא אמר? מה דיברנו? איך הוא הגיב?" data-log-text />
      {text.trim() && (
        <div className="mt-2 space-y-2 rounded-xl bg-slate-50 p-3">
          <input className="input bg-white" value={next} onChange={(e) => setNext(e.target.value)} placeholder="הצעד הבא (לא חובה)" />
          <div className="flex flex-wrap gap-1.5">
            {QUICK.map((q) => <button key={q.n} type="button" onClick={() => setNextDay(inDays(q.n))} className={clsx('chip bg-white text-xs', nextDay === inDays(q.n) && 'chip-on')}>{q.label}</button>)}
            <input type="date" className="input w-auto bg-white py-1.5 text-sm" value={nextDay} onChange={(e) => setNextDay(e.target.value)} />
          </div>
          <select className="input bg-white" value={stage} onChange={(e) => setStage(e.target.value as Stage)}>
            <option value="">השלב נשאר: {stageOf(p.stage).label}</option>
            {STAGES.filter((x) => x.key !== p.stage).map((x) => <option key={x.key} value={x.key}>לעבור ל: {x.label}</option>)}
          </select>
        </div>
      )}
      <button disabled={busy || !text.trim()} onClick={save} className="btn-primary mt-3 w-full justify-center">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'רישום'}</button>
    </div>
  );
}

// ── What was agreed ─────────────────────────────────────────────────────────
function Deals({ p, onChange }: { p: Partner; onChange: () => void }) {
  const [adding, setAdding] = useState<'ME' | 'THEM' | null>(null);
  const deals = p.deals || [];
  const open = (side: string) => deals.filter((d) => d.side === side && !d.done);
  const owe = open('ME').filter((d) => d.kind === 'PAYMENT').reduce((s, d) => s + (d.amount || 0), 0);
  const owed = open('THEM').filter((d) => d.kind === 'PAYMENT').reduce((s, d) => s + (d.amount || 0), 0);
  const paidMe = deals.filter((d) => d.side === 'THEM' && d.kind === 'PAYMENT' && d.done).reduce((s, d) => s + (d.amount || 0), 0);
  const paidHim = deals.filter((d) => d.side === 'ME' && d.kind === 'PAYMENT' && d.done).reduce((s, d) => s + (d.amount || 0), 0);
  const toggle = async (d: Deal) => {
    await api.put(`/partners/${p.id}/deals/${d.id}`, { done: !d.done });
    onChange();
    if (!d.done) toast.success(d.kind === 'PAYMENT' ? 'סומן כשולם' : 'סומן כבוצע');
  };
  const del = async (d: Deal) => { if (confirm('למחוק את ההסכמה?')) { await api.delete(`/partners/${p.id}/deals/${d.id}`); onChange(); } };
  const column = (side: 'ME' | 'THEM', title: string) => {
    const list = deals.filter((d) => d.side === side);
    return (
      <div className="min-w-0">
        <div className="mb-1.5 flex items-center justify-between">
          <p className={clsx('text-xs font-bold', side === 'ME' ? 'text-primary-700' : 'text-emerald-700')}>{title}</p>
          <button onClick={() => setAdding(side)} className="flex items-center gap-0.5 text-xs font-semibold text-primary-700" data-add-deal={side}><Plus className="w-3.5 h-3.5" />הוספה</button>
        </div>
        {list.length === 0 ? <p className="rounded-xl border border-dashed border-slate-200 p-3 text-center text-xs text-slate-400">עוד אין</p> : (
          <div className="space-y-1.5">
            {list.map((d) => (
              <div key={d.id} className={clsx('flex items-start gap-2 rounded-xl border p-2.5', d.done ? 'border-slate-100 bg-slate-50' : 'border-slate-200 bg-white')} data-deal>
                <button onClick={() => toggle(d)} className={clsx('mt-0.5 grid h-5 w-5 flex-shrink-0 place-items-center rounded-md border', d.done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300')} aria-label="בוצע">
                  {d.done && <Check className="h-3.5 w-3.5" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className={clsx('text-sm', d.done ? 'text-slate-400 line-through' : 'text-slate-800')}>{d.text}</p>
                  <p className="text-[11px] text-slate-500">
                    {dealKindLabel(d.kind)}{d.amount ? <b className="text-slate-700"> · {money(d.amount)}</b> : null}
                    {d.client ? ` · ${d.client.fullName}` : ''}
                    {!d.done && d.dueDate ? <span className={clsx(daysFrom(d.dueDate) < 0 && 'font-semibold text-red-600')}> · עד {shortDate(d.dueDate)}</span> : null}
                    {d.done && d.doneAt ? ` · בוצע ${shortDate(d.doneAt)}` : ''}
                  </p>
                </div>
                <button onClick={() => del(d)} className="p-0.5 text-slate-300 hover:text-red-500" aria-label="מחיקה"><X className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };
  return (
    <div className="card p-4" data-deals>
      <p className="mb-3 text-sm font-bold text-slate-700">מה סיכמנו</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {column('ME', 'מה אני עושה בשבילו')}
        {column('THEM', 'מה הוא עושה בשבילי')}
      </div>
      {(owe || owed || paidMe || paidHim) > 0 && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-xs text-slate-600">
          {owe > 0 && <span>אני צריך לשלם לו: <b className="text-red-600">{money(owe)}</b></span>}
          {owed > 0 && <span>הוא צריך לשלם לי: <b className="text-emerald-700">{money(owed)}</b></span>}
          {paidHim > 0 && <span>שילמתי לו עד היום: <b>{money(paidHim)}</b></span>}
          {paidMe > 0 && <span>קיבלתי ממנו עד היום: <b>{money(paidMe)}</b></span>}
        </div>
      )}
      {adding && <DealForm partnerId={p.id} side={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); onChange(); }} />}
    </div>
  );
}

function DealForm({ partnerId, side, clientId, kind: k0, onClose, onSaved }: { partnerId: string; side: 'ME' | 'THEM'; clientId?: string; kind?: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ side, kind: k0 || 'PROMOTION', text: '', amount: '', dueDate: '', clientId: clientId || '' });
  const { data: clients = [] } = useQuery<{ id: string; fullName: string }[]>({ queryKey: ['clients'], queryFn: () => api.get('/clients').then((r) => r.data), enabled: f.kind === 'PAYMENT' || f.kind === 'REFERRAL' });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.text.trim()) return toast.error('מה סיכמתם?');
    setBusy(true);
    try { await api.post(`/partners/${partnerId}/deals`, f); toast.success('נשמר'); onSaved(); } catch { toast.error('שגיאה בשמירה'); } finally { setBusy(false); }
  };
  const hint = f.kind === 'PAYMENT' ? (f.side === 'ME' ? 'לדוגמה: עמלת הפניה 10% על הלקוח' : 'לדוגמה: תשלום על הרצאה אצלו') : f.kind === 'PROMOTION' ? (f.side === 'ME' ? 'לדוגמה: לפרסם אותו בסטטוס פעם בחודש' : 'לדוגמה: ימליץ עליי בקבוצה שלו') : 'מה בדיוק סוכם';
  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal animate-fade-in">
        <div className="modal-header">
          <h2 className="font-semibold text-slate-900">מה סיכמנו</h2>
          <button onClick={onClose} className="btn-ghost p-1.5 rounded-lg"><X className="w-4 h-4" /></button>
        </div>
        <form onSubmit={save} className="p-6 space-y-4" data-deal-form>
          <div className="grid grid-cols-2 gap-2">
            {(['ME', 'THEM'] as const).map((x) => (
              <button key={x} type="button" onClick={() => setF({ ...f, side: x })} className={clsx('rounded-xl border px-3 py-2.5 text-sm font-semibold', f.side === x ? 'border-primary-500 bg-primary-50 text-primary-800' : 'border-slate-200 text-slate-500')}>
                {x === 'ME' ? 'אני עושה בשבילו' : 'הוא עושה בשבילי'}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DEAL_KINDS.map((d) => <button key={d.key} type="button" onClick={() => setF({ ...f, kind: d.key })} className={clsx('chip text-xs', f.kind === d.key && 'chip-on')}>{d.label}</button>)}
          </div>
          <div><label className="label">מה סוכם *</label><textarea className="input min-h-[70px] resize-none" value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder={hint} autoFocus /></div>
          <div className="grid grid-cols-2 gap-3">
            {f.kind === 'PAYMENT' && <div><label className="label">סכום (₪)</label><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>}
            <div><label className="label">עד מתי</label><input type="date" className="input" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></div>
          </div>
          {(f.kind === 'PAYMENT' || f.kind === 'REFERRAL') && (
            <div>
              <label className="label">על איזה לקוח (לא חובה)</label>
              <select className="input" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })}>
                <option value="">—</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
              </select>
            </div>
          )}
          <button type="submit" disabled={busy} className="btn-primary w-full justify-center py-2.5">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'שמירה'}</button>
        </form>
      </div>
    </div>
  );
}

// ── Clients who came through him ────────────────────────────────────────────
function Referrals({ p, onChange }: { p: Partner; onChange: () => void }) {
  const [picking, setPicking] = useState(false);
  const [fee, setFee] = useState<string | null>(null);
  const { data: clients = [] } = useQuery<{ id: string; fullName: string; referredById?: string | null }[]>({ queryKey: ['clients'], queryFn: () => api.get('/clients').then((r) => r.data), enabled: picking });
  const list = p.referrals || [];
  const attach = async (clientId: string) => {
    if (!clientId) return;
    await api.post(`/partners/${p.id}/referrals`, { clientId });
    setPicking(false);
    onChange();
    toast.success('נרשם שהלקוח הגיע דרכו');
    if (p.deals?.some((d) => d.side === 'ME' && d.kind === 'PAYMENT')) setFee(clientId);
  };
  const detach = async (clientId: string) => { await api.post(`/partners/${p.id}/referrals`, { clientId, remove: true }); onChange(); };
  return (
    <div className="card p-4" data-referrals>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-bold text-slate-700">לקוחות שהגיעו דרכו {list.length ? <span className="text-emerald-700">({list.length})</span> : null}</p>
        <button className="flex items-center gap-1 text-xs font-semibold text-primary-700" onClick={() => setPicking(!picking)}><UserPlus className="w-3.5 h-3.5" />לקוח שהגיע ממנו</button>
      </div>
      {picking && (
        <select className="input mb-2" defaultValue="" onChange={(e) => attach(e.target.value)} data-pick-client>
          <option value="">בחירת לקוח...</option>
          {clients.filter((c) => !list.some((r) => r.id === c.id)).map((c) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
        </select>
      )}
      {list.length === 0 ? <p className="text-xs text-slate-400">עוד לא הגיעו לקוחות דרכו.</p> : (
        <div className="divide-y divide-slate-100">
          {list.map((c) => (
            <div key={c.id} className="flex items-center gap-2 py-2">
              <Link to={`/clients/${c.id}`} className="flex-1 text-sm font-medium text-primary-700 hover:underline">{c.fullName}{c.businessName ? <span className="text-slate-500"> · {c.businessName}</span> : null}</Link>
              <span className="text-xs text-slate-400">{shortDate(c.startDate)}</span>
              <button onClick={() => detach(c.id)} className="p-0.5 text-slate-300 hover:text-red-500" aria-label="הסרה"><X className="h-3.5 w-3.5" /></button>
            </div>
          ))}
        </div>
      )}
      {fee && <DealForm partnerId={p.id} side="ME" kind="PAYMENT" clientId={fee} onClose={() => setFee(null)} onSaved={() => { setFee(null); onChange(); }} />}
    </div>
  );
}

// ── Everything that happened ────────────────────────────────────────────────
function Timeline({ p, onChange }: { p: Partner; onChange: () => void }) {
  const list = p.activities || [];
  const del = async (aid: string) => { if (confirm('למחוק את הרישום?')) { await api.delete(`/partners/${p.id}/activities/${aid}`); onChange(); } };
  return (
    <div data-timeline>
      <p className="mb-1.5 text-sm font-bold text-slate-600">היסטוריה {list.length ? `(${list.length})` : ''}</p>
      {list.length === 0 ? <p className="card p-4 text-center text-sm text-slate-400">עוד לא נרשם כלום. אחרי כל שיחה כדאי לרשום מה נאמר.</p> : (
        <div className="card p-0">
          {list.map((a, i) => {
            const k = kindOf(a.kind);
            return (
              <div key={a.id} className={clsx('flex gap-3 px-4 py-3', i && 'border-t border-slate-100')}>
                <span className="mt-0.5 grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600"><k.icon className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-slate-500">{k.label} · {whenLabel(a.at)} <span className="text-slate-400">({shortDate(a.at)})</span></p>
                  <p className="whitespace-pre-wrap text-sm text-slate-800">{a.text}</p>
                </div>
                <button onClick={() => del(a.id)} className="self-start p-0.5 text-slate-300 hover:text-red-500" aria-label="מחיקה"><X className="h-3.5 w-3.5" /></button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

