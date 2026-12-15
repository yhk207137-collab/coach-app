// The WhatsApp assistant: link its number with a pairing code, see that it is connected, and what it can do.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Bot, CheckCircle2, Loader2, Smartphone, Unplug, RefreshCw, AlertTriangle } from 'lucide-react';
import api from '../services/api';
import { copyText } from '../utils/clipboard';

interface Status {
  brain: boolean;
  whatsapp: { state: 'off' | 'connecting' | 'waiting_for_code' | 'connected' | 'logged_out'; code?: string; codeAt?: number; botNumber?: string; ownerNumber?: string; error?: string; qr?: string; log?: string[] };
  settings: { morningBrief: boolean; morningBriefTime: string; dailyLimit: number };
  usedToday: number;
}

const local = (n?: string) => (n ? (n.startsWith('972') ? '0' + n.slice(3) : n) : '');

const EXAMPLES = [
  'מה קורה עם (שם הלקוח)?',
  'סיכום לפגישה של היום עם (שם הלקוח): סיכמנו ש...',
  'העלתי לסטטוס: (מעבירים לו את הטקסט)',
  'העלתי ללינקדאין: (מדביקים את הפוסט)',
  'אילו פגישות יש לי השבוע?',
  'אילו פגישות מחכות לסיכום?',
];

export default function AssistantPage() {
  const qc = useQueryClient();
  const { data: s, isLoading } = useQuery<Status>({
    queryKey: ['assistant-status'],
    queryFn: () => api.get('/assistant-admin/status').then((r) => r.data),
    refetchInterval: (q) => (q.state.data?.whatsapp.state === 'connected' ? 30_000 : 3_000),
  });
  const [owner, setOwner] = useState('');
  const [bot, setBot] = useState('');
  const [busy, setBusy] = useState(false);

  const pair = async (mode: 'code' | 'qr' = 'code') => {
    setBusy(true);
    try {
      const r = await api.post('/assistant-admin/pair', { mode, owner: owner || s?.whatsapp.ownerNumber, bot: bot || s?.whatsapp.botNumber });
      qc.setQueryData(['assistant-status'], r.data);
      if (r.data.whatsapp.error) toast.error(r.data.whatsapp.error);
    } catch (e: any) {
      toast.error(e?.response?.data?.error || 'לא הצליח, נסה שוב');
    } finally {
      setBusy(false);
    }
  };
  const unlink = async () => {
    if (!confirm('לנתק את הוואטסאפ של העוזר? אחר כך אפשר לחבר שוב עם קוד חדש.')) return;
    const r = await api.post('/assistant-admin/unlink');
    qc.setQueryData(['assistant-status'], r.data);
  };
  const setPref = async (body: Partial<Status['settings']>) => {
    const r = await api.post('/assistant-admin/prefs', body);
    qc.setQueryData(['assistant-status'], r.data);
  };

  if (isLoading || !s) return <div className="grid place-items-center py-20"><Loader2 className="h-6 w-6 animate-spin text-primary-600" /></div>;
  const wa = s.whatsapp;
  const connected = wa.state === 'connected';

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="page-header">
        <h1 className="page-title flex items-center gap-2"><Bot className="h-6 w-6 text-primary-600" />עוזר וואטסאפ</h1>
      </div>

      {!s.brain && (
        <div className="card flex gap-3 border-amber-200 bg-amber-50 text-sm text-amber-900" data-no-brain>
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <div>העוזר עוד לא מחובר ל-Claude: חסר מפתח ה-API בשרת (<span dir="ltr">ANTHROPIC_API_KEY</span> ב-Railway). אפשר לחבר את הוואטסאפ כבר עכשיו, והוא יתחיל לענות כשהמפתח יוכנס.</div>
        </div>
      )}

      <section className="card space-y-4" data-wa-state={wa.state}>
        {connected ? (
          <>
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-8 w-8 text-emerald-500" />
              <div>
                <div className="font-bold text-slate-900">הוואטסאפ של העוזר מחובר</div>
                <div className="text-sm text-slate-500">מספר העוזר <span dir="ltr">{local(wa.botNumber)}</span> · עונה רק למספר <span dir="ltr">{local(wa.ownerNumber)}</span></div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <a href={`https://wa.me/${wa.botNumber}`} target="_blank" rel="noreferrer" className="btn-primary">לכתוב לעוזר</a>
              <button type="button" onClick={unlink} className="btn-secondary"><Unplug className="h-4 w-4" />ניתוק</button>
            </div>
          </>
        ) : wa.qr ? (
          <div className="space-y-3 text-center" data-pair-qr>
            <div className="text-sm font-semibold text-slate-600">סורקים את הקוד מהטלפון של העוזר</div>
            <img src={wa.qr} alt="QR לחיבור" className="mx-auto h-64 w-64 rounded-xl border border-slate-200 bg-white p-2" />
            <ol className="space-y-1.5 text-right text-sm text-slate-700">
              <li>1. בטלפון של המספר של העוזר פותחים וואטסאפ.</li>
              <li>2. ⋮ (למעלה) ← <b>מכשירים מקושרים</b> ← <b>קישור מכשיר</b>.</li>
              <li>3. מכוונים את המצלמה לריבוע הזה.</li>
            </ol>
            <p className="text-xs text-slate-500">המסך הזה צריך להיות פתוח בטלפון או במחשב אחר מהטלפון של העוזר. הקוד מתחלף לבד כל כמה שניות.</p>
            <button type="button" onClick={() => pair('code')} disabled={busy} className="btn-secondary mx-auto">חיבור בקוד במקום</button>
          </div>
        ) : wa.code ? (
          <div className="space-y-3 text-center" data-pair-code>
            <div className="text-sm font-semibold text-slate-600">קוד הצימוד למספר <span dir="ltr">{local(wa.botNumber)}</span></div>
            <button type="button" onClick={() => copyText(wa.code!.replace('-', '')).then(() => toast.success('הקוד הועתק'))} className="mx-auto block rounded-2xl bg-navy-900 px-6 py-4 font-mono text-3xl font-bold tracking-[0.2em] text-white" dir="ltr">{wa.code}</button>
            <ol className="space-y-1.5 text-right text-sm text-slate-700">
              <li>1. בטלפון שבו נמצא המספר של העוזר, פותחים וואטסאפ.</li>
              <li>2. ⋮ (למעלה) ← <b>מכשירים מקושרים</b> ← <b>קישור מכשיר</b>.</li>
              <li>3. לוחצים למטה על <b>קישור באמצעות מספר טלפון</b> ומקלידים את הקוד.</li>
            </ol>
            <p className="text-xs text-slate-500">הקוד תקף כדקה וחצי. כשהחיבור מצליח, המסך הזה מתעדכן לבד.</p>
            <button type="button" onClick={() => pair('code')} disabled={busy} className="btn-secondary mx-auto"><RefreshCw className="h-4 w-4" />קוד חדש</button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-slate-900"><Smartphone className="h-5 w-5 text-primary-600" />חיבור הוואטסאפ של העוזר</div>
            {wa.state === 'logged_out' && <p className="text-sm text-amber-700">העוזר נותק מהטלפון. אפשר לחבר שוב.</p>}
            {wa.state === 'connecting' && <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" />מתחבר…</p>}
            <label className="block text-sm">
              <span className="font-semibold text-slate-700">המספר של העוזר (המספר שמקשרים)</span>
              <input className="input mt-1" dir="ltr" inputMode="tel" placeholder="05X-XXXXXXX" defaultValue={local(wa.botNumber)} onChange={(e) => setBot(e.target.value)} data-bot-number />
            </label>
            <label className="block text-sm">
              <span className="font-semibold text-slate-700">המספר שלך (רק ממנו העוזר יקבל הודעות)</span>
              <input className="input mt-1" dir="ltr" inputMode="tel" placeholder="05X-XXXXXXX" defaultValue={local(wa.ownerNumber)} onChange={(e) => setOwner(e.target.value)} data-owner-number />
            </label>
            {wa.error && <p className="text-sm text-red-600">{wa.error}</p>}
            <button type="button" onClick={() => pair('code')} disabled={busy} className="btn-primary w-full justify-center" data-get-code>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}קבלת קוד צימוד
            </button>
            <button type="button" onClick={() => pair('qr')} disabled={busy} className="btn-secondary w-full justify-center" data-get-qr>
              חיבור בסריקת QR
            </button>
            <p className="text-xs text-slate-500">החיבור לא רשמי של וואטסאפ. בסיכון רק המספר של העוזר, לא המספר שלך.</p>
          </div>
        )}
      </section>

      {!!wa.log?.length && !connected && (
        <details className="card text-xs text-slate-500" data-wa-log>
          <summary className="cursor-pointer font-semibold text-slate-600">מה קרה בחיבור (לבדיקה)</summary>
          <ul className="mt-2 space-y-1" dir="rtl">{wa.log.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </details>
      )}

      <section className="card space-y-3">
        <h2 className="font-bold text-slate-900">מה אפשר לכתוב לו</h2>
        <ul className="space-y-1.5 text-sm text-slate-700">
          {EXAMPLES.map((e) => <li key={e} className="rounded-lg bg-slate-50 px-3 py-2">{e}</li>)}
        </ul>
        <p className="text-xs text-slate-500">סיכומים, פוסטים ומשימות נשמרים ישר במערכת. כל דבר שיוצא לאנשים אחרים בשמך מחכה ל"כן" שלך.</p>
      </section>

      <section className="card space-y-3 text-sm">
        <h2 className="font-bold text-slate-900">הגדרות</h2>
        <label className="flex items-center justify-between gap-3">
          <span>סיכום בוקר בוואטסאפ</span>
          <span className="flex items-center gap-2">
            <input type="time" className="input w-28" dir="ltr" value={s.settings.morningBriefTime} onChange={(e) => setPref({ morningBriefTime: e.target.value })} />
            <input type="checkbox" className="h-5 w-5 accent-primary-600" checked={s.settings.morningBrief} onChange={(e) => setPref({ morningBrief: e.target.checked })} />
          </span>
        </label>
        <label className="flex items-center justify-between gap-3">
          <span>מקסימום הודעות ביום <span className="text-slate-400">(היום: {s.usedToday})</span></span>
          <input type="number" min={5} max={500} className="input w-24" dir="ltr" defaultValue={s.settings.dailyLimit} onBlur={(e) => setPref({ dailyLimit: Number(e.target.value) })} />
        </label>
      </section>
    </div>
  );
}
