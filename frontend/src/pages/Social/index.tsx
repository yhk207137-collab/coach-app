// Social networks: a 30-day content plan and a log of what went up (WhatsApp status, LinkedIn).
// Nothing is posted from here; the owner posts and marks it.
// On a phone: a strip of days with a dot per post, one day's posts below it, and one main button
// per post ("להעלות עכשיו") that hands the text and picture to WhatsApp or LinkedIn.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { CalendarRange, History, Check, Copy, Paperclip, Trash2, Plus, Loader2, X, Eye, Send, ChevronDown, Undo2 } from 'lucide-react';
import api from '../../services/api';
import { useLinkFlag } from '../../hooks/useLinkFlag';
import { copyText } from '../../utils/clipboard';

type Platform = 'WHATSAPP' | 'LINKEDIN';
interface Post {
  id: string; platform: Platform; day: string; text: string; planned: boolean; posted: boolean; postedAt: string | null;
  fileUrl: string | null; fileName: string | null; fileType: string | null; views: number | null; notes: string | null;
}
interface Data { today: string; posts: Post[]; filesKept?: boolean }

const NET: Record<Platform, { label: string; short: string; cls: string; dot: string }> = {
  WHATSAPP: { label: 'סטטוס וואטסאפ', short: 'וואטסאפ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  LINKEDIN: { label: 'לינקדאין', short: 'לינקדאין', cls: 'bg-sky-50 text-sky-700 border-sky-200', dot: 'bg-sky-600' },
};
const PLATFORMS: Platform[] = ['WHATSAPP', 'LINKEDIN'];
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const LETTERS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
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

type State = 'posted' | 'missed' | 'ready' | 'empty';
const stateOf = (p: Post, today: string): State => (p.posted ? 'posted' : p.day < today ? 'missed' : p.text.trim() || p.fileUrl ? 'ready' : 'empty');
const STATE: Record<State, { label: string; cls: string; dot: string }> = {
  posted: { label: 'עלה', cls: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
  missed: { label: 'לא סומן שעלה', cls: 'bg-amber-50 text-amber-700', dot: 'bg-amber-400' },
  ready: { label: 'מוכן להעלאה', cls: 'bg-primary-50 text-primary-700', dot: 'bg-primary-400' },
  empty: { label: 'עוד אין תוכן', cls: 'bg-slate-100 text-slate-500', dot: 'bg-slate-300' },
};

function Media({ p }: { p: Post }) {
  if (!p.fileUrl) return null;
  if (p.fileType?.startsWith('image/')) return <a href={p.fileUrl} target="_blank" rel="noreferrer" className="flex-shrink-0"><img src={p.fileUrl} alt="" className="h-28 w-20 rounded-xl object-cover border border-slate-200" /></a>;
  if (p.fileType?.startsWith('video/')) return <video src={p.fileUrl} controls preload="metadata" className="h-28 w-20 flex-shrink-0 rounded-xl border border-slate-200 bg-black object-cover" />;
  return <a href={p.fileUrl} target="_blank" rel="noreferrer" className="text-xs text-primary-600 underline flex-shrink-0">{p.fileName || 'קובץ'}</a>;
}

// The file is fetched ahead, so "להעלות עכשיו" can hand it to the phone's share menu at once
// (a phone allows sharing only straight from the tap).
function usePreparedFile(p: Post, wanted: boolean) {
  const ref = useRef<File | null>(null);
  useEffect(() => {
    ref.current = null;
    if (!wanted || !p.fileUrl) return;
    let alive = true;
    fetch(p.fileUrl).then((r) => (r.ok ? r.blob() : null)).then((b) => {
      if (alive && b) ref.current = new File([b], p.fileName || 'file', { type: p.fileType || b.type });
    }).catch(() => {});
    return () => { alive = false; };
  }, [p.fileUrl, p.fileName, p.fileType, wanted]);
  return ref;
}

// One place in the plan (or one thing that went up): text, file, "להעלות עכשיו", "עלה".
function PostCard({ p, today, onChange }: { p: Post; today: string; onChange: () => void }) {
  const [text, setText] = useState(p.text);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const prepared = usePreparedFile(p, !p.posted);
  const state = stateOf({ ...p, text }, today);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); onChange(); } catch (e: any) { toast.error(e.response?.data?.error || 'הפעולה נכשלה'); } finally { setBusy(false); }
  };
  const saveText = () => { if (text !== p.text) run(() => save(p.id, { text }), 'נשמר'); };
  const copy = async () => { (await copyText(text)) ? toast.success('הטקסט הועתק') : toast.error('לא הצלחתי להעתיק'); };

  // WhatsApp: the phone's share menu (choose "הסטטוס שלי"), with the picture. LinkedIn: a new post with the text.
  // Where sharing is not possible, the text is copied and the right place opens.
  const publish = async () => {
    if (text !== p.text) save(p.id, { text }).catch(() => {});
    if (p.platform === 'LINKEDIN') {
      await copyText(text);
      window.open(`https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(text)}`, '_blank', 'noopener');
      toast.success(p.fileUrl ? 'הטקסט הועתק. את התמונה מוסיפים בלינקדאין' : 'הטקסט הועתק ונפתח פוסט חדש בלינקדאין');
      return;
    }
    const file = prepared.current;
    const withFile = file && navigator.canShare?.({ files: [file] }) ? { files: [file], text } : null;
    if (navigator.share && (withFile || !p.fileUrl)) {
      try { await navigator.share(withFile || { text }); return; } catch (e: any) { if (e?.name === 'AbortError') return; }
    }
    await copyText(text);
    toast.success(p.fileUrl ? 'הטקסט הועתק. בוואטסאפ: סטטוס, ומוסיפים את התמונה' : 'הטקסט הועתק. בוואטסאפ: סטטוס, ומדביקים');
  };

  return (
    <div data-post={p.platform} className={clsx('rounded-2xl border bg-white p-4 shadow-sm', p.posted ? 'border-emerald-200' : state === 'missed' ? 'border-amber-200' : 'border-slate-200')}>
      <div className="flex items-center gap-2 mb-3">
        <span className={clsx('inline-flex items-center gap-1.5 text-xs font-semibold border rounded-full px-2.5 py-0.5', NET[p.platform].cls)}><span className={clsx('w-1.5 h-1.5 rounded-full', NET[p.platform].dot)} />{NET[p.platform].label}</span>
        <span className="flex-1" />
        {busy && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
        <span className={clsx('text-xs font-semibold rounded-full px-2.5 py-0.5 flex items-center gap-1', STATE[state].cls)}>{state === 'posted' && <Check className="w-3.5 h-3.5" />}{STATE[state].label}</span>
      </div>

      <div className="flex gap-3">
        <textarea className="input text-sm leading-relaxed flex-1 min-w-0" rows={text ? Math.min(8, Math.max(3, text.split('\n').length + 1)) : 3}
          placeholder="מה עולה? (נשמר לבד)" value={text} onChange={(e) => setText(e.target.value)} onBlur={saveText} />
        <Media p={p} />
      </div>

      {p.posted ? (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <label className="flex items-center gap-2 text-sm text-slate-600"><Eye className="w-4 h-4" />צפיות
            <input className="input py-1.5 text-sm w-24" type="number" min={0} defaultValue={p.views ?? ''} onBlur={(e) => { if (String(p.views ?? '') !== e.target.value) run(() => save(p.id, { views: e.target.value }), 'נשמר'); }} />
          </label>
          <span className="flex-1" />
          <button className="text-xs text-slate-500 hover:underline flex items-center gap-1" disabled={busy} onClick={() => run(() => save(p.id, { posted: false }), 'סומן: לא עלה')}><Undo2 className="w-3.5 h-3.5" />ביטול "עלה"</button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 mt-3">
          <button type="button" data-publish className={clsx('btn justify-center text-white', p.platform === 'WHATSAPP' ? 'bg-[#25D366] hover:bg-[#1fb857]' : 'bg-[#0a66c2] hover:bg-[#0958a8]')}
            disabled={!text.trim() && !p.fileUrl} onClick={publish}><Send className="w-4 h-4" />להעלות עכשיו</button>
          <button type="button" data-mark-posted className="btn-secondary justify-center" disabled={busy} onClick={() => run(() => save(p.id, { text, posted: true }), 'סומן: עלה')}><Check className="w-4 h-4" />עלה</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 text-xs">
        <button className="text-slate-600 hover:text-primary-700 flex items-center gap-1" disabled={busy} onClick={() => fileRef.current?.click()}><Paperclip className="w-3.5 h-3.5" />{p.fileUrl ? 'החלפת תמונה / סרטון' : 'תמונה / סרטון'}</button>
        {text.trim() && <button className="text-slate-600 hover:text-primary-700 flex items-center gap-1" onClick={copy}><Copy className="w-3.5 h-3.5" />העתקה</button>}
        <button className="text-slate-400 hover:text-slate-600 flex items-center gap-0.5 mr-auto" onClick={() => setMore((v) => !v)}>עוד<ChevronDown className={clsx('w-3.5 h-3.5 transition-transform', more && 'rotate-180')} /></button>
      </div>
      {more && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-2 pt-2 border-t border-slate-100 text-xs">
          {p.fileUrl && <button className="text-slate-500 hover:underline" onClick={() => run(() => save(p.id, { removeFile: true }), 'הקובץ הוסר')}>הסרת הקובץ</button>}
          <button className="text-red-500 hover:underline flex items-center gap-1" onClick={() => { if (confirm('למחוק?')) run(() => api.delete(`/social/${p.id}`), 'נמחק'); }}><Trash2 className="w-3.5 h-3.5" />מחיקה</button>
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) run(() => save(p.id, {}, f), 'הקובץ נשמר'); e.target.value = ''; }} />
    </div>
  );
}

// Builds empty places for 30 days. Open by itself only when there is no plan ahead.
function PlanBuilder({ data, onChange, open: openAtStart }: { data: Data; onChange: () => void; open: boolean }) {
  const [open, setOpen] = useState(openAtStart);
  const [start, setStart] = useState(data.today);
  const [building, setBuilding] = useState(false);
  const lastPlanned = data.posts.filter((p) => p.planned).map((p) => p.day).sort().pop();
  const build = async () => {
    setBuilding(true);
    try {
      const { data: r } = await api.post('/social/plan', { start });
      toast.success(r.created ? `נוספו ${r.created} מקומות לתוכן, עד ${dayLabel(r.end)}` : 'התוכנית לימים האלה כבר קיימת');
      onChange();
    } catch { toast.error('הבנייה נכשלה'); } finally { setBuilding(false); }
  };
  return (
    <div className="card p-0 overflow-hidden">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-3 px-4 py-3 text-right">
        <CalendarRange className="w-5 h-5 text-primary-600 flex-shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="block font-semibold text-slate-900">תוכנית ל־30 יום</span>
          <span className="block text-xs text-slate-500">{lastPlanned && lastPlanned >= data.today ? `יש תוכנית עד ${dayLabel(lastPlanned)}` : 'עוד אין תוכנית קדימה'}</span>
        </span>
        <ChevronDown className={clsx('w-4 h-4 text-slate-400 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3 border-t border-slate-100 pt-3">
          <p className="text-sm text-slate-600">נוצר לוח ריק: <b>סטטוס וואטסאפ</b> בכל יום ראשון עד חמישי, ו<b>לינקדאין</b> בימים ראשון, שלישי וחמישי. שישי ושבת נשארים ריקים. בכל מקום כותבים מה עולה, ובבוקר הטקסט מגיע אליך במייל.</p>
          <div className="flex flex-wrap items-end gap-2">
            <div><label className="label">מתחילים מ־</label><input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></div>
            <button className="btn-primary" onClick={build} disabled={building}>{building ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarRange className="w-4 h-4" />}בניית 30 יום</button>
          </div>
          <p className="text-xs text-slate-400">ימים שכבר יש בהם מקום לא נוצרים שוב, כך שאפשר ללחוץ שוב כדי להמשיך את התוכנית קדימה.</p>
        </div>
      )}
    </div>
  );
}

function PlanTab({ data, onChange }: { data: Data; onChange: () => void }) {
  const [selected, setSelected] = useState(data.today);
  const stripRef = useRef<HTMLDivElement>(null);
  const byDay = useMemo(() => {
    const m = new Map<string, Post[]>();
    for (const p of data.posts) {
      if (!m.has(p.day)) m.set(p.day, []);
      m.get(p.day)!.push(p);
    }
    for (const list of m.values()) list.sort((a, b) => (a.platform === b.platform ? 0 : a.platform === 'WHATSAPP' ? -1 : 1));
    return m;
  }, [data]);
  // From the Sunday two weeks back to the last planned day (at least two weeks ahead).
  const lastDay = [...byDay.keys()].sort().pop() || data.today;
  const first = addDays(data.today, -weekday(data.today) - 14);
  const last = [lastDay, addDays(data.today, 13)].sort().pop()!;
  const days: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);

  useEffect(() => {
    stripRef.current?.querySelector(`[data-strip-day="${selected}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [selected]);

  const weekStart = addDays(data.today, -weekday(data.today));
  const thisWeek = data.posts.filter((p) => p.day >= weekStart && p.day <= addDays(weekStart, 6));
  const posts = byDay.get(selected) || [];
  const addTo = async (platform: Platform) => {
    try { await save(null, { day: selected, platform, planned: true }); onChange(); } catch { toast.error('ההוספה נכשלה'); }
  };
  const hasFuture = [...byDay.keys()].some((d) => d >= data.today);

  return (
    <div className="space-y-4">
      {thisWeek.length > 0 && (
        <p className="text-sm text-slate-600">השבוע עלו <b className="text-slate-900">{thisWeek.filter((p) => p.posted).length}</b> מתוך <b className="text-slate-900">{thisWeek.length}</b></p>
      )}

      <div ref={stripRef} data-day-strip className="-mx-4 px-4 lg:mx-0 lg:px-0 flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {days.map((d) => {
          const list = byDay.get(d) || [];
          const on = d === selected;
          return (
            <button key={d} type="button" data-strip-day={d} onClick={() => setSelected(d)}
              className={clsx('flex-shrink-0 w-12 rounded-2xl border py-2 text-center transition-colors',
                on ? 'bg-navy-900 border-navy-900 text-white' : d === data.today ? 'bg-primary-50 border-primary-200 text-navy-900' : 'bg-white border-slate-200 text-slate-600',
                weekday(d) === 0 && 'mr-2')}>
              <span className="block text-[11px] font-semibold opacity-70">{LETTERS[weekday(d)]}</span>
              <span className="block text-base font-bold leading-tight">{Number(d.slice(8))}</span>
              <span className="mt-1 flex h-2 justify-center gap-0.5">
                {list.map((p) => <span key={p.id} className={clsx('w-1.5 h-1.5 rounded-full', STATE[stateOf(p, data.today)].dot)} />)}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <h2 className="font-bold text-slate-900">{dayLabel(selected)}</h2>
        {selected === data.today && <span className="badge bg-primary-100 text-primary-700">היום</span>}
      </div>

      {posts.length === 0 ? (
        <p className="card text-sm text-slate-500 text-center">אין כלום ביום הזה.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {posts.map((p) => <PostCard key={p.id + p.text + p.posted + (p.fileUrl || '') + p.views} p={p} today={data.today} onChange={onChange} />)}
        </div>
      )}

      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-slate-500">הוספה ליום הזה:</span>
        {PLATFORMS.map((pl) => (
          <button key={pl} type="button" data-add-slot={pl} className="chip py-1 text-xs" onClick={() => addTo(pl)}><Plus className="w-3.5 h-3.5" />{NET[pl].short}</button>
        ))}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        {(['posted', 'ready', 'empty', 'missed'] as State[]).map((s) => (
          <span key={s} className="flex items-center gap-1.5"><span className={clsx('w-2 h-2 rounded-full', STATE[s].dot)} />{STATE[s].label}</span>
        ))}
      </div>

      <PlanBuilder data={data} onChange={onChange} open={!hasFuture} />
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
        {PLATFORMS.map((pl) => (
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
  const views = (pl: Platform) => posted.filter((p) => p.platform === pl && p.day.startsWith(month)).reduce((s, p) => s + (p.views || 0), 0);
  const shown = posted.filter((p) => net === 'ALL' || p.platform === net);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        {PLATFORMS.map((pl) => (
          <div key={pl} className="card p-4">
            <p className="text-xs text-slate-500 flex items-center gap-1.5"><span className={clsx('w-1.5 h-1.5 rounded-full', NET[pl].dot)} />{NET[pl].label} החודש</p>
            <p className="text-2xl font-bold text-slate-900">{thisMonth(pl)}</p>
            {views(pl) > 0 && <p className="text-xs text-slate-500">{views(pl).toLocaleString('he-IL')} צפיות</p>}
          </div>
        ))}
      </div>
      {adding ? <NewPostForm today={data.today} onDone={() => { setAdding(false); onChange(); }} /> : <button className="btn-primary w-full sm:w-auto justify-center" onClick={() => setAdding(true)}><Plus className="w-4 h-4" />העליתי משהו שלא היה בתוכנית</button>}
      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        {(['ALL', ...PLATFORMS] as const).map((k) => (
          <button key={k} onClick={() => setNet(k)} className={clsx('chip', net === k && 'chip-on')}>{k === 'ALL' ? 'הכול' : NET[k].label}</button>
        ))}
      </div>
      {shown.length === 0 && <p className="text-sm text-slate-500 text-center py-6">עוד לא סומן שום דבר שעלה. בתוכנית לוחצים "עלה" אחרי שמעלים, או כאן "העליתי".</p>}
      <div className="space-y-3">
        {shown.map((p) => (
          <div key={p.id}>
            <p className="text-xs font-semibold text-slate-500 mb-1">{dayLabel(p.day)}</p>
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
    <div className="space-y-4 max-w-4xl">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="page-title">רשתות</h1>
          <p className="page-subtitle">סטטוס וואטסאפ ולינקדאין: מה מתוכנן ומה עלה</p>
        </div>
      </div>
      {data?.filesKept === false && (
        <div data-files-warning className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>שים לב:</b> תמונות וסרטונים נשמרים כרגע בשרת רק עד העדכון הבא של המערכת. כדי שיישמרו לתמיד צריך לחבר לשרת דיסק קבוע (Volume) ב-Railway.
        </div>
      )}
      <p className="text-xs text-slate-500">אפשר גם לשלוח לעוזר בוואטסאפ את התמונה או הסרטון שהעלית, והוא ישמור אותם כאן. ולבקש ממנו: "תביא לי מה העליתי ב-3 בדצמבר".</p>
      <div className="flex gap-2">
        <button className={clsx('chip', tab === 'plan' && 'chip-on')} onClick={() => setTab('plan')}><CalendarRange className="w-4 h-4" />תוכנית</button>
        <button className={clsx('chip', tab === 'log' && 'chip-on')} onClick={() => setTab('log')}><History className="w-4 h-4" />מה עלה</button>
      </div>
      {isLoading || !data ? <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>
        : tab === 'plan' ? <PlanTab data={data} onChange={refresh} /> : <LogTab data={data} onChange={refresh} autoAdd={addLink} />}
    </div>
  );
}
