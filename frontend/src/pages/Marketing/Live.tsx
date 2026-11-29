// "הקמפיין עכשיו": a small screen for the phone's home screen. Today's numbers, who just joined,
// and the running promotions; refreshes itself every 20 seconds while it is open.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import clsx from 'clsx';
import { Eye, UserPlus, FileDown, Mail, ChevronLeft, Loader2, Smartphone, X } from 'lucide-react';
import api from '../../services/api';

interface LiveData {
  now: string;
  today: { visitors: number; signups: number; downloads: number };
  lastHour: number;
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
    if (lastSeen.current && lastSeen.current !== first.id) {
      setFresh(first);
      try { navigator.vibrate?.([120, 60, 120]); } catch { /* not on every phone */ }
      const t = setTimeout(() => setFresh(null), 12_000);
      return () => clearTimeout(t);
    }
    lastSeen.current = first.id;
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

  return (
    <div className="min-h-screen bg-[#0A1E3C] text-white" dir="rtl">
      <div className="max-w-md mx-auto px-4 pt-[max(16px,env(safe-area-inset-top))] pb-10">
        <header className="flex items-center justify-between py-3">
          <div>
            <h1 className="text-xl font-bold">הקמפיין עכשיו</h1>
            <p className="text-xs text-slate-300 flex items-center gap-1.5 mt-0.5">
              <span className="relative flex w-2 h-2"><span className="absolute inline-flex h-full w-full rounded-full bg-[#5CE1E6] opacity-75 animate-ping" /><span className="relative inline-flex w-2 h-2 rounded-full bg-[#5CE1E6]" /></span>
              חי · {dataUpdatedAt ? `עודכן ${ago(new Date(dataUpdatedAt).toISOString(), tick)}` : 'טוען…'}
            </p>
          </div>
          <Link to="/marketing/tracking" className="text-xs text-[#5CE1E6] flex items-center gap-0.5">למעקב המלא <ChevronLeft className="w-4 h-4" /></Link>
        </header>

        {fresh && (
          <div className="mb-3 rounded-2xl bg-[#5CE1E6] text-[#0A1E3C] px-4 py-3 flex items-center gap-3 animate-fade-in shadow-lg">
            <UserPlus className="w-6 h-6 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="font-bold">מצטרף/ת חדש/ה! 🎉</p>
              <p className="text-sm truncate">{fresh.name} · {fresh.source}</p>
            </div>
            <button onClick={() => setFresh(null)} className="p-1"><X className="w-4 h-4" /></button>
          </div>
        )}

        {isLoading ? <div className="flex justify-center py-24"><Loader2 className="w-7 h-7 animate-spin text-[#5CE1E6]" /></div>
          : isError || !data ? <p className="text-center py-24 text-slate-300">לא הצלחתי לטעון. בדוק את החיבור לאינטרנט.</p> : (
          <>
            <p className="text-sm text-slate-300 mb-2">היום</p>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'נכנסו', value: data.today.visitors, icon: Eye },
                { label: 'נרשמו', value: data.today.signups, icon: UserPlus, strong: true },
                { label: 'הורידו', value: data.today.downloads, icon: FileDown },
              ].map((t) => (
                <div key={t.label} className={clsx('rounded-2xl px-3 py-4 text-center', t.strong ? 'bg-[#5CE1E6] text-[#0A1E3C]' : 'bg-white/10')}>
                  <t.icon className={clsx('w-5 h-5 mx-auto mb-1', t.strong ? 'text-[#0A1E3C]' : 'text-[#5CE1E6]')} />
                  <p className="text-3xl font-bold leading-none">{t.value}</p>
                  <p className={clsx('text-xs mt-1.5', t.strong ? 'text-[#0A1E3C]/80' : 'text-slate-300')}>{t.label}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-400 mt-2">בשעה האחרונה נכנסו {data.lastHour} · ברשימת הדיוור {data.subscribers}</p>

            {data.waiting > 0 && (
              <Link to="/marketing/tracking" className="mt-4 flex items-center gap-3 rounded-2xl bg-amber-400 text-[#0A1E3C] px-4 py-3">
                <Mail className="w-5 h-5 flex-shrink-0" />
                <span className="flex-1 text-sm font-semibold">{data.waiting === 1 ? 'מייל אחד מחכה לאישור שלך' : `${data.waiting} מיילים מחכים לאישור שלך`}</span>
                <ChevronLeft className="w-4 h-4" />
              </Link>
            )}

            <p className="text-sm text-slate-300 mt-6 mb-2">הצטרפו לאחרונה</p>
            <div className="rounded-2xl bg-white/5 divide-y divide-white/10">
              {data.latest.length === 0 ? <p className="text-center text-slate-400 text-sm py-6">עוד אין מצטרפים ביממה וחצי האחרונות</p>
                : data.latest.map((c) => (
                  <div key={c.id} className={clsx('px-4 py-2.5 flex items-center gap-3', fresh?.id === c.id && 'bg-[#5CE1E6]/15')}>
                    <div className="w-8 h-8 rounded-full bg-[#5CE1E6]/20 text-[#5CE1E6] flex items-center justify-center text-sm font-bold flex-shrink-0">{c.name[0]}</div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{c.name}</p>
                      <p className="text-xs text-slate-400 truncate">{c.source}{!c.onList && ' · בלי רשימת דיוור'}</p>
                    </div>
                    <span className="text-xs text-slate-400 flex-shrink-0">{ago(c.at, tick)}</span>
                  </div>
                ))}
            </div>

            {data.promotions.length > 0 && (
              <>
                <p className="text-sm text-slate-300 mt-6 mb-2">פרסומים אחרונים</p>
                <div className="space-y-2">
                  {data.promotions.map((p) => (
                    <div key={p.id} className="rounded-2xl bg-white/5 px-4 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium truncate">{p.name}</p>
                        <span className="text-xs text-slate-400 flex-shrink-0">{showDay(p.day)}</span>
                      </div>
                      <p className="text-xs text-slate-300 mt-1">נכנסו <b className="text-white">{p.visitors}</b> · נרשמו <b className="text-[#5CE1E6]">{p.signups}</b> · הורידו <b className="text-white">{p.downloads}</b></p>
                    </div>
                  ))}
                </div>
              </>
            )}

            {!standalone() && (
              <div className="mt-8 rounded-2xl border border-white/15 p-4 text-center">
                <Smartphone className="w-6 h-6 mx-auto text-[#5CE1E6] mb-2" />
                <p className="text-sm font-semibold">רוצה את המסך הזה באייקון במסך הבית?</p>
                <button onClick={install} className="mt-3 w-full rounded-xl bg-[#5CE1E6] text-[#0A1E3C] font-bold py-2.5">הוספה למסך הבית</button>
                {(showHow || !canInstall) && (
                  <p className="text-xs text-slate-300 mt-3 leading-relaxed">
                    {iphone
                      ? 'באייפון: לחץ על כפתור השיתוף (ריבוע עם חץ למעלה) בתחתית ספארי, ובחר "הוספה למסך הבית".'
                      : 'באנדרואיד: בתפריט של כרום (שלוש הנקודות למעלה) בחר "הוספה למסך הבית" או "התקנת אפליקציה".'}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
