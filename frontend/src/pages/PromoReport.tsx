// The advertiser's report of one promotion, at /r/<token>: how many clicked, left details and
// downloaded the guide, and the cost per lead. Open without logging in; numbers only, never who.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import { Loader2, MousePointerClick, UserCheck, Download, MailOpen, RefreshCw } from 'lucide-react';

interface Report {
  name: string; day: string; visitors: number; signups: number; downloads: number; mailReaders: number;
  cost: number | null; cpl: number | null; costPerDownload: number | null; costPerClick: number | null;
  daily: { day: string; visitors: number; signups: number }[]; at: string;
}

const showDay = (d: string) => { const [, m, dd] = d.split('-'); return `${+dd}/${+m}`; };
const ils = (n: number) => `${n.toLocaleString('he-IL', { maximumFractionDigits: n < 100 ? 1 : 0 })} ₪`;
const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : '');

export default function PromoReport() {
  const { token } = useParams<{ token: string }>();
  const [r, setR] = useState<Report | null>(null);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = () => {
    setLoading(true);
    axios.get(`/api/public/promo-report/${token}`)
      .then((x) => setR(x.data))
      .catch((e) => { if (e?.response?.status === 404) setMissing(true); })
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    document.title = 'דוח פרסום';
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  if (missing) return <Shell><p className="py-20 text-center text-slate-500">הדוח הזה לא קיים או שהקישור בוטל.</p></Shell>;
  if (!r) return <Shell><div className="flex justify-center py-24"><Loader2 className="h-7 w-7 animate-spin text-slate-400" /></div></Shell>;

  const max = Math.max(1, ...r.daily.map((d) => d.visitors));
  const tiles = [
    { icon: MousePointerClick, label: 'הקליקו על הקישור', n: r.visitors, sub: r.mailReaders ? `${pct(r.visitors, r.mailReaders)} ממי שפתח את המייל` : null, money: r.costPerClick, moneyLabel: 'לקליק' },
    { icon: UserCheck, label: 'השאירו פרטים (לידים)', n: r.signups, sub: r.visitors ? `${pct(r.signups, r.visitors)} מהמקליקים` : null, money: r.cpl, moneyLabel: 'לליד (CPL)' },
    { icon: Download, label: 'הורידו את המדריך', n: r.downloads, sub: r.signups ? `${pct(r.downloads, r.signups)} מהלידים` : null, money: r.costPerDownload, moneyLabel: 'להורדה' },
  ];
  return (
    <Shell>
      <header className="mb-5">
        <p className="text-sm font-semibold text-primary-700">דוח פרסום</p>
        <h1 className="text-2xl font-bold text-slate-900">{r.name}</h1>
        <p className="text-sm text-slate-500">פורסם ב-{showDay(r.day)}/{r.day.slice(0, 4)}{r.cost ? ` · עלות הפרסום ${ils(r.cost)}` : ''}</p>
      </header>

      {r.cpl !== null && (
        <div className="mb-4 rounded-2xl bg-navy-900 p-5 text-white" data-cpl>
          <p className="text-sm opacity-80">עלות לליד (CPL)</p>
          <p className="text-4xl font-bold">{ils(r.cpl)}</p>
          <p className="mt-1 text-sm opacity-80">{ils(r.cost!)} ÷ {r.signups} לידים</p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl border border-slate-200 bg-white p-4" data-tile>
            <t.icon className="mb-2 h-5 w-5 text-primary-600" />
            <p className="text-3xl font-bold text-slate-900">{t.n.toLocaleString('he-IL')}</p>
            <p className="text-sm font-medium text-slate-700">{t.label}</p>
            {t.sub && <p className="text-xs text-slate-500">{t.sub}</p>}
            {t.money !== null && <p className="mt-2 border-t border-slate-100 pt-2 text-sm text-slate-600"><b className="text-slate-900">{ils(t.money)}</b> {t.moneyLabel}</p>}
          </div>
        ))}
      </div>

      {r.mailReaders > 0 && (
        <p className="mt-3 flex items-center gap-1.5 text-sm text-slate-600"><MailOpen className="h-4 w-4 text-slate-400" />פתחו את המייל: <b>{r.mailReaders.toLocaleString('he-IL')}</b> <span className="text-xs text-slate-400">(הערכה)</span></p>
      )}

      {r.daily.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-bold text-slate-700">יום אחרי יום</h2>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="space-y-2">
              {r.daily.slice(-30).map((d) => (
                <div key={d.day} className="flex items-center gap-3 text-sm">
                  <span className="w-12 flex-shrink-0 text-slate-500">{showDay(d.day)}</span>
                  <div className="h-4 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-primary-500" style={{ width: `${Math.max(3, (d.visitors / max) * 100)}%` }} />
                  </div>
                  <span className="w-28 flex-shrink-0 whitespace-nowrap text-left text-xs text-slate-700"><b>{d.visitors}</b> קליקים{d.signups ? <span className="text-emerald-700"> · {d.signups} לידים</span> : null}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <footer className="mt-6 flex items-center justify-between text-xs text-slate-400">
        <span>מתעדכן לבד כל דקה · עודכן {new Date(r.at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}</span>
        <button onClick={load} className="flex items-center gap-1 hover:text-slate-600"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />רענון</button>
      </footer>
      <p className="mt-3 text-xs text-slate-400">"הקליקו" נספר פעם אחת לכל מכשיר. מוצגים רק מספרים, בלי פרטים של אף אחד.</p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div dir="rtl" className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-2xl px-4 py-6">
        {children}
        <p className="mt-8 text-center text-xs text-slate-400">יהושע כהן · אסטרטגיה וליווי לעמותות</p>
      </div>
    </div>
  );
}
