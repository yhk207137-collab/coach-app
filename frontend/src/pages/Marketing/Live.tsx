// "הקמפיין עכשיו": a small screen for the phone's home screen. Today's numbers, who just joined,
// and the running promotions; refreshes itself every 20 seconds while it is open.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import clsx from 'clsx';
import { UserPlus, Mail, ChevronLeft, Loader2, Smartphone, X, Copy, LayoutGrid } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../services/api';

interface LiveData {
  now: string;
  today: { visitors: number; signups: number; downloads: number };
  lastHour: number;
  lastHourSignups: number;
  latest: { id: string; name: string; at: string; source: string; onList: boolean }[];
  promotions: { id: string; name: string; day: string; visitors: number; signups: number; downloads: number }[];
  waiting: number;
  subscribers: number;
}

type InstallOffer = Event & { prompt: () => Promise<void> };
let offer: InstallOffer | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  if (location.pathname !== '/live') return;
  e.preventDefault();
  offer = e as InstallOffer;
  window.dispatchEvent(new Event('live-install-offer'));
});

const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
const ago = (d: string, now: number) => {
  const s = Math.max(0, Math.round((now - new Date(d).getTime()) / 1000));
  if (s < 60) return 'עכשיו';
  if (s < 3600) return `לפני ${Math.round(s / 60)} דק׳`;
  if (s < 86400) return `לפני ${Math.round(s / 3600)} שע׳`;
  return format(new Date(d), 'd/M HH:mm');
};
const showDay = (d: string) => { const [, m, dd] = d.split('-'); return `${+dd}/${+m}`; };

export default function LivePage() {
  const { data, dataUpdatedAt, isLoading, isError } = useQuery<LiveData>({
    queryKey: ['marketing-live'],
    queryFn: () => api.get('/marketing/live').then((r) => r.data),
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  });
  const [tick, setTick] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 5000); return () => clearInterval(t); }, []);

  // Someone new since the last refresh: a banner and a short buzz.
  const lastSeen = useRef<string | null>(null);
  const [fresh, setFresh] = useState<LiveData['latest'][number] | null>(null);
  useEffect(() => {
    const first = data?.latest[0];
    if (!first) return;
    const key = `${first.id}:${first.at}`;
    if (lastSeen.current && lastSeen.current !== key) {
      setFresh(first);
      try { navigator.vibrate?.([120, 60, 120]); } catch { /* not on every phone */ }
      const t = setTimeout(() => setFresh(null), 12_000);
      return () => clearTimeout(t);
    }
    lastSeen.current = key;
  }, [data]);
  useEffect(() => { if (fresh) lastSeen.current = fresh.id; }, [fresh]);

  const [canInstall, setCanInstall] = useState(!!offer);
  const [showHow, setShowHow] = useState(false);
  useEffect(() => {
    const on = () => setCanInstall(true);
    window.addEventListener('live-install-offer', on);
    return () => window.removeEventListener('live-install-offer', on);
  }, []);
  const install = async () => {
    if (offer) { await offer.prompt(); offer = null; setCanInstall(false); } else setShowHow(true);
  };
  const iphone = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const [widget, setWidget] = useState<{ url: string; json: string } | null>(null);
  const openWidget = async () => {
    try { setWidget((await api.get('/marketing/live/widget')).data); } catch { toast.error('לא הצלחתי להביא את הקישור'); }
  };
  const copy = async (t: string) => {
    try { await navigator.clipboard.writeText(t); toast.success('הקישור הועתק'); } catch { toast.error('לא הצלחתי להעתיק'); }
  };

  return (
    <div className="min-h-screen bg-[#0A1E3C] text-white flex justify-center" dir="rtl">
      <div className="w-full max-w-[340px] px-3 pt-[max(12px,env(safe-area-inset-top))] pb-6">
        <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold flex items-center gap-1.5">
              <span className="relative flex w-2 h-2"><span className="absolute inline-flex h-full w-full rounded-full bg-[#5CE1E6] opacity-75 animate-ping" /><span className="relative inline-flex w-2 h-2 rounded-full bg-[#5CE1E6]" /></span>
              הקמפיין היום
            </p>
            <span className="text-[11px] text-slate-400">{dataUpdatedAt ? `עודכן ${ago(new Date(dataUpdatedAt).toISOString(), tick)}` : 'טוען…'}</span>
          </div>

          {fresh && (
            <div className="mt-2 rounded-xl bg-[#5CE1E6] text-[#0A1E3C] px-3 py-1.5 text-xs font-bold flex items-center gap-2 animate-fade-in">
              <UserPlus className="w-4 h-4 flex-shrink-0" /> <span className="flex-1 truncate">נרשם/ה עכשיו · {fresh.source}</span>
              <button onClick={() => setFresh(null)}><X className="w-3.5 h-3.5" /></button>
            </div>
          )}

          {isLoading ? <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-[#5CE1E6]" /></div>
            : isError || !data ? <p className="text-center py-6 text-xs text-slate-300">לא הצלחתי לטעון. בדוק את החיבור.</p> : (
            <>
              <div className="grid grid-cols-3 gap-1.5 mt-2.5">
                {[
                  { label: 'נכנסו', value: data.today.visitors },
                  { label: 'נרשמו', value: data.today.signups, strong: true },
                  { label: 'הורידו', value: data.today.downloads },
                ].map((t) => (
                  <div key={t.label} className={clsx('rounded-xl py-2 text-center', t.strong ? 'bg-[#5CE1E6] text-[#0A1E3C]' : 'bg-white/10')}>
                    <p className="text-2xl font-bold leading-none">{t.value}</p>
                    <p className={clsx('text-[11px] mt-1', t.strong ? 'text-[#0A1E3C]/80' : 'text-slate-300')}>{t.label}</p>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5">בשעה האחרונה: {data.lastHour} נכנסו · {data.lastHourSignups} נרשמו</p>

              {data.latest.length > 0 && (
                <div className="mt-2.5 space-y-1">
                  {data.latest.slice(0, 4).map((c) => (
                    <p key={c.id + c.at} className={clsx('text-xs flex items-center gap-1.5', fresh?.id === c.id ? 'text-[#5CE1E6]' : 'text-slate-200')}>
                      <UserPlus className="w-3 h-3 flex-shrink-0 text-[#5CE1E6]" />
                      <span className="flex-1 truncate">נרשם/ה · {c.source}</span>
                      <span className="text-[11px] text-slate-400 flex-shrink-0">{ago(c.at, tick)}</span>
                    </p>
                  ))}
                </div>
              )}

              {data.promotions.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-white/10 space-y-1">
                  {data.promotions.slice(0, 3).map((p) => (
                    <p key={p.id} className="text-xs flex items-center gap-1.5 text-slate-200">
                      <span className="flex-1 truncate">{p.name}</span>
                      <span className="flex-shrink-0 text-slate-400"><b className="text-white">{p.visitors}</b> נכנסו · <b className="text-[#5CE1E6]">{p.signups}</b> נרשמו</span>
                    </p>
                  ))}
                </div>
              )}

              {data.waiting > 0 && (
                <Link to="/marketing/tracking" className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-amber-400 text-[#0A1E3C] px-3 py-1.5 text-xs font-semibold">
                  <Mail className="w-3.5 h-3.5" /> <span className="flex-1">{data.waiting === 1 ? 'מייל אחד מחכה לאישור שלך' : `${data.waiting} מיילים מחכים לאישור שלך`}</span>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </Link>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between mt-2 px-1">
          <Link to="/marketing/tracking" className="text-[11px] text-[#5CE1E6]">למעקב המלא</Link>
          {!standalone() && <button onClick={install} className="text-[11px] text-slate-300 flex items-center gap-1"><Smartphone className="w-3 h-3" /> הוספה למסך הבית</button>}
        </div>
        <button onClick={openWidget} className="mt-3 w-full rounded-xl border border-white/15 text-xs text-slate-200 py-2 flex items-center justify-center gap-1.5">
          <LayoutGrid className="w-3.5 h-3.5 text-[#5CE1E6]" /> קוביה קטנה למסך הבית (ווידג'ט)
        </button>
        {widget && (
          <div className="mt-2 rounded-xl bg-white/[0.06] border border-white/10 p-3 text-[11px] text-slate-300 leading-relaxed space-y-2">
            <p>זה הקישור לקוביה: שלושה מספרים בלבד, נרשמו · הורידו · פתחו מייל. אין בו שמות, ואין צורך בסיסמה, ולכן <b className="text-white">לא לשתף אותו</b>.</p>
            <div className="rounded-lg bg-[#0A1E3C] p-2 break-all" dir="ltr">{widget.url}</div>
            <button onClick={() => copy(widget.url)} className="w-full rounded-lg bg-[#5CE1E6] text-[#0A1E3C] font-bold py-2 flex items-center justify-center gap-1.5"><Copy className="w-3.5 h-3.5" /> העתקת הקישור</button>
            <p>באנדרואיד: מתקינים מחנות Play אפליקציית ווידג'ט שמציגה דף אינטרנט (מחפשים "web widget"), מוסיפים את הווידג'ט שלה למסך הבית בגודל קטן, ומדביקים בה את הקישור.</p>
            <iframe title="תצוגה" src={widget.url} className="w-full h-24 rounded-lg border-0" />
          </div>
        )}
        {!standalone() && (showHow || !canInstall) && (
          <p className="text-[11px] text-slate-400 mt-1.5 px-1 leading-relaxed">
            {iphone
              ? 'באייפון: בספארי לחץ על כפתור השיתוף ובחר "הוספה למסך הבית".'
              : 'באנדרואיד: בתפריט של כרום (⋮) בחר "הוספה למסך הבית".'}
          </p>
        )}
      </div>
    </div>
  );
}
