// Social networks: a 30-day content plan and a log of what went up (WhatsApp status, LinkedIn).
// Nothing is posted from here; the owner posts and marks it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { CalendarRange, History, Check, Copy, Paperclip, Trash2, Plus, Loader2, X, Eye } from 'lucide-react';
import api from '../../services/api';
import { useLinkFlag } from '../../hooks/useLinkFlag';

type Platform = 'WHATSAPP' | 'LINKEDIN';
interface Post {
  id: string; platform: Platform; day: string; text: string; planned: boolean; posted: boolean; postedAt: string | null;
  fileUrl: string | null; fileName: string | null; fileType: string | null; views: number | null; notes: string | null;
}
interface Data { today: string; posts: Post[] }

const NET: Record<Platform, { label: string; cls: string; dot: string }> = {
  WHATSAPP: { label: 'סטטוס וואטסאפ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  LINKEDIN: { label: 'לינקדאין', cls: 'bg-sky-50 text-sky-700 border-sky-200', dot: 'bg-sky-600' },
};
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayLabel = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  return `יום ${DAYS[d.getUTCDay()]}, ${d.getUTCDate()}.${d.getUTCMonth() + 1}`;
};

async function save(id: string | null, fields: Record<string, any>, file?: File | null) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) form.append(k, String(v));
  if (file) form.append('file', file);
  return id ? api.put(`/social/${id}`, form) : api.post('/social', form);
}

function Media({ p }: { p: Post }) {
  if (!p.fileUrl) return null;
  if (p.fileType?.startsWith('image/')) return <a href={p.fileUrl} target="_blank" rel="noreferrer"><img src={p.fileUrl} alt="" className="h-24 rounded-lg object-cover border border-slate-200" /></a>;
  if (p.fileType?.startsWith('video/')) return <video src={p.fileUrl} controls preload="metadata" className="h-40 rounded-lg border border-slate-200 bg-black" />;
  return <a href={p.fileUrl} target="_blank" rel="noreferrer" className="text-xs text-primary-600 underline">{p.fileName || 'קובץ'}</a>;
}

// One place in the plan (or one thing that went up): text, file, "went up".
function PostCard({ p, today, onChange }: { p: Post; today: string; onChange: () => void }) {
  const [text, setText] = useState(p.text);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); onChange(); } catch (e: any) { toast.error(e.response?.data?.error || 'הפעולה נכשלה'); } finally { setBusy(false); }
  };
  const saveText = () => { if (text !== p.text) run(() => save(p.id, { text }), 'נשמר'); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast.success('הטקסט הועתק'); } catch { toast.error('לא הצלחתי להעתיק'); }
  };
  const missed = !p.posted && p.day < today;
  return (
    <div className={clsx('rounded-xl border p-3 space-y-2', p.posted ? 'border-emerald-200 bg-emerald-50/40' : missed ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200 bg-white')}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className={clsx('inline-flex items-center gap-1.5 text-xs font-semibold border rounded-full px-2 py-0.5', NET[p.platform].cls)}><span className={clsx('w-1.5 h-1.5 rounded-full', NET[p.platform].dot)} />{NET[p.platform].label}</span>
        {p.posted
          ? <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1"><Check className="w-3.5 h-3.5" />עלה</span>
          : missed ? <span className="text-xs text-amber-700">לא סומן שעלה</span> : null}
        {busy && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
      </div>
      <textarea className="input text-sm leading-relaxed" rows={text ? Math.min(8, Math.max(3, text.split('\n').length + 1)) : 2} placeholder="מה עולה? (נשמר כשיוצאים מהתיבה)" value={text} onChange={(e) => setText(e.target.value)} onBlur={saveText} />
      <Media p={p} />
      {p.posted && (
        <label className="flex items-center gap-2 text-xs text-slate-600"><Eye className="w-3.5 h-3.5" />צפיות:
          <input className="input py-1 text-xs w-24" type="number" min={0} defaultValue={p.views ?? ''} onBlur={(e) => { if (String(p.views ?? '') !== e.target.value) run(() => save(p.id, { views: e.target.value }), 'נשמר'); }} />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {!p.posted
          ? <button className="btn-primary text-xs py-1.5" disabled={busy} onClick={() => run(() => save(p.id, { text, posted: true }), 'סומן: עלה')}><Check className="w-3.5 h-3.5" />עלה</button>
          : <button className="btn-secondary text-xs py-1.5" disabled={busy} onClick={() => run(() => save(p.id, { posted: false }), 'סומן: לא עלה')}>ביטול "עלה"</button>}
        {text.trim() && <button className="btn-secondary text-xs py-1.5" onClick={copy}><Copy className="w-3.5 h-3.5" />העתקה</button>}
        <button className="btn-secondary text-xs py-1.5" disabled={busy} onClick={() => fileRef.current?.click()}><Paperclip className="w-3.5 h-3.5" />{p.fileUrl ? 'החלפת קובץ' : 'תמונה / סרטון'}</button>
        {p.fileUrl && <button className="text-xs text-slate-500 hover:underline" onClick={() => run(() => save(p.id, { removeFile: true }), 'הקובץ הוסר')}>הסרת הקובץ</button>}
        <button className="text-xs text-red-500 hover:underline mr-auto flex items-center gap-1" onClick={() => { if (confirm('למחוק?')) run(() => api.delete(`/social/${p.id}`), 'נמחק'); }}><Trash2 className="w-3.5 h-3.5" />מחיקה</button>
        <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) run(() => save(p.id, {}, f), 'הקובץ נשמר'); e.target.value = ''; }} />
      </div>
    </div>
  );
}

function PlanTab({ data, onChange }: { data: Data; onChange: () => void }) {
  const [start, setStart] = useState(data.today);
  const [building, setBuilding] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const byDay = useMemo(() => {
    const m = new Map<string, Post[]>();
    for (const p of data.posts.filter((x) => x.planned || !x.posted || x.day >= data.today)) {
      if (!m.has(p.day)) m.set(p.day, []);
      m.get(p.day)!.push(p);
    }
    return m;
  }, [data]);
  const future = [...byDay.keys()].filter((d) => d >= data.today).sort();
  const past = [...byDay.keys()].filter((d) => d < data.today && d >= addDays(data.today, -14)).sort().reverse();
  const lastPlanned = data.posts.filter((p) => p.planned).map((p) => p.day).sort().pop();
  const build = async () => {
    setBuilding(true);
    try {
      const { data: r } = await api.post('/social/plan', { start });
      toast.success(r.created ? `נוספו ${r.created} מקומות לתוכן, עד ${dayLabel(r.end)}` : 'התוכנית לימים האלה כבר קיימת');
      onChange();
    } catch { toast.error('הבנייה נכשלה'); } finally { setBuilding(false); }
  };
  const addTo = async (day: string, platform: Platform) => {
    try { await save(null, { day, platform, planned: true }); onChange(); } catch { toast.error('ההוספה נכשלה'); }
  };
  return (
    <div className="space-y-4">
      <div className="card p-4 space-y-3">
        <p className="font-semibold text-slate-900">תוכנית ל־30 יום</p>
        <p className="text-sm text-slate-600">נוצר לוח ריק: <b>סטטוס וואטסאפ</b> בכל יום ראשון עד חמישי, ו<b>לינקדאין</b> בימים ראשון, שלישי וחמישי. שישי ושבת נשארים ריקים. בכל מקום כותבים מה עולה, ובבוקר הטקסט מגיע אליך במייל.</p>
        {lastPlanned && lastPlanned >= data.today && <p className="text-xs text-slate-500">יש תוכנית עד {dayLabel(lastPlanned)}.</p>}
        <div className="flex flex-wrap items-end gap-2">
          <div><label className="label">מתחילים מ־</label><input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></div>
          <button className="btn-primary" onClick={build} disabled={building}>{building ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarRange className="w-4 h-4" />}בניית 30 יום</button>
        </div>
        <p className="text-xs text-slate-400">ימים שכבר יש בהם מקום לא נוצרים שוב, כך שאפשר ללחוץ שוב כדי להמשיך את התוכנית קדימה.</p>
      </div>

      {future.length === 0 && <p className="text-sm text-slate-500 text-center py-6">עוד אין תוכנית. בוחרים תאריך התחלה ולוחצים "בניית 30 יום".</p>}
      {future.map((day) => (
        <div key={day} className="card p-4 space-y-3" data-day={day}>
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-slate-900">{dayLabel(day)}</h3>
            {day === data.today && <span className="badge bg-primary-100 text-primary-700">היום</span>}
            <div className="mr-auto flex gap-1">
              {(['WHATSAPP', 'LINKEDIN'] as Platform[]).map((pl) => (
                <button key={pl} className="text-xs text-slate-500 hover:text-primary-600 flex items-center gap-0.5" onClick={() => addTo(day, pl)} title={`הוספת ${NET[pl].label}`}><Plus className="w-3 h-3" />{pl === 'WHATSAPP' ? 'וואטסאפ' : 'לינקדאין'}</button>
              ))}
            </div>
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            {byDay.get(day)!.map((p) => <PostCard key={p.id + p.text + p.posted + (p.fileUrl || '')} p={p} today={data.today} onChange={onChange} />)}
          </div>
        </div>
      ))}

      {past.length > 0 && (
        <button className="text-sm text-slate-500 hover:underline" onClick={() => setShowPast((v) => !v)}>{showPast ? 'הסתרת' : 'הצגת'} הימים שעברו (שבועיים אחרונים)</button>
      )}
      {showPast && past.map((day) => (
        <div key={day} className="card p-4 space-y-3 opacity-90">
          <h3 className="font-semibold text-slate-700">{dayLabel(day)}</h3>
          <div className="grid md:grid-cols-2 gap-3">
            {byDay.get(day)!.map((p) => <PostCard key={p.id + p.text + p.posted + (p.fileUrl || '')} p={p} today={data.today} onChange={onChange} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

function NewPostForm({ today, onDone }: { today: string; onDone: () => void }) {
  const [platform, setPlatform] = useState<Platform>('WHATSAPP');
  const [day, setDay] = useState(today);
  const [text, setText] = useState('');
  const [views, setViews] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!text.trim() && !file) return toast.error('צריך טקסט או קובץ');
    setBusy(true);
    try {
      await save(null, { platform, day, text, posted: true, views: views || undefined }, file);
      toast.success('נשמר');
      onDone();
    } catch (e: any) { toast.error(e.response?.data?.error || 'השמירה נכשלה'); } finally { setBusy(false); }
  };
  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center justify-between"><p className="font-semibold text-slate-900">העליתי</p><button onClick={onDone} className="text-slate-400"><X className="w-4 h-4" /></button></div>
      <div className="flex flex-wrap gap-2">
        {(['WHATSAPP', 'LINKEDIN'] as Platform[]).map((pl) => (
          <button key={pl} onClick={() => setPlatform(pl)} className={clsx('text-sm border rounded-full px-3 py-1', platform === pl ? NET[pl].cls + ' font-semibold' : 'border-slate-200 text-slate-500')}>{NET[pl].label}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        <div><label className="label">תאריך</label><input type="date" className="input" value={day} onChange={(e) => setDay(e.target.value)} /></div>
        <div><label className="label">צפיות (אם ידוע)</label><input type="number" min={0} className="input w-32" value={views} onChange={(e) => setViews(e.target.value)} /></div>
      </div>
      <textarea className="input text-sm" rows={4} placeholder="הטקסט שעלה" value={text} onChange={(e) => setText(e.target.value)} />
      <label className="btn-secondary text-sm w-fit cursor-pointer"><Paperclip className="w-4 h-4" />{file ? file.name : 'צירוף תמונה או סרטון'}<input type="file" accept="image/*,video/*" hidden onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
      <button className="btn-primary" onClick={submit} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}שמירה</button>
    </div>
  );
}

function LogTab({ data, onChange, autoAdd }: { data: Data; onChange: () => void; autoAdd?: boolean }) {
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (autoAdd) setAdding(true); }, [autoAdd]);
  const [net, setNet] = useState<'ALL' | Platform>('ALL');
  const posted = data.posts.filter((p) => p.posted).sort((a, b) => (b.day + (b.postedAt || '')).localeCompare(a.day + (a.postedAt || '')));
  const month = data.today.slice(0, 7);
  const thisMonth = (pl: Platform) => posted.filter((p) => p.platform === pl && p.day.startsWith(month)).length;
  const shown = posted.filter((p) => net === 'ALL' || p.platform === net);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        {(['WHATSAPP', 'LINKEDIN'] as Platform[]).map((pl) => (
          <div key={pl} className="card p-4"><p className="text-xs text-slate-500">{NET[pl].label} החודש</p><p className="text-2xl font-bold text-slate-900">{thisMonth(pl)}</p></div>
        ))}
      </div>
      {adding ? <NewPostForm today={data.today} onDone={() => { setAdding(false); onChange(); }} /> : <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="w-4 h-4" />העליתי משהו שלא היה בתוכנית</button>}
      <div className="flex gap-2">
        {(['ALL', 'WHATSAPP', 'LINKEDIN'] as const).map((k) => (
          <button key={k} onClick={() => setNet(k)} className={clsx('text-sm px-3 py-1 rounded-lg', net === k ? 'btn-primary' : 'btn-secondary')}>{k === 'ALL' ? 'הכול' : NET[k].label}</button>
        ))}
      </div>
      {shown.length === 0 && <p className="text-sm text-slate-500 text-center py-6">עוד לא סומן שום דבר שעלה. בתוכנית לוחצים "עלה" אחרי שמעלים, או כאן "העליתי".</p>}
      <div className="space-y-3">
        {shown.map((p) => (
          <div key={p.id}>
            <p className="text-xs text-slate-500 mb-1">{dayLabel(p.day)}</p>
            <PostCard key={p.id + p.text + p.posted + (p.fileUrl || '') + p.views} p={p} today={data.today} onChange={onChange} />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SocialPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'plan' | 'log'>('plan');
  // /social?add=1 (the + button): straight to "what went up" with the form open.
  const [addLink] = useLinkFlag('add');
  useEffect(() => { if (addLink) setTab('log'); }, [addLink]);
  const { data, isLoading } = useQuery<Data>({ queryKey: ['social'], queryFn: () => api.get('/social').then((r) => r.data) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['social'] });
  return (
    <div className="space-y-5 max-w-4xl">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">רשתות חברתיות</h1>
          <p className="page-subtitle">סטטוס וואטסאפ ולינקדאין: מה מתוכנן ומה עלה</p>
        </div>
      </div>
      <div className="flex gap-2">
        <button className={clsx('text-sm px-3 py-1.5 rounded-lg flex items-center gap-1.5', tab === 'plan' ? 'btn-primary' : 'btn-secondary')} onClick={() => setTab('plan')}><CalendarRange className="w-4 h-4" />תוכנית 30 יום</button>
        <button className={clsx('text-sm px-3 py-1.5 rounded-lg flex items-center gap-1.5', tab === 'log' ? 'btn-primary' : 'btn-secondary')} onClick={() => setTab('log')}><History className="w-4 h-4" />מה עלה</button>
      </div>
      {isLoading || !data ? <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>
        : tab === 'plan' ? <PlanTab data={data} onChange={refresh} /> : <LogTab data={data} onChange={refresh} autoAdd={addLink} />}
    </div>
  );
}
