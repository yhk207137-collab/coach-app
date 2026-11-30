// A list of a client's meetings for printing or saving as PDF: date only (no weekday, no hour),
// with or without the subject. Built for sending to the client.
import { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { useQuery } from '@tanstack/react-query';
import { X, Printer } from 'lucide-react';
import api from '../../services/api';

interface MeetingLite { id: string; date: string; type: string }
interface Props {
  clientName: string;
  meetings: MeetingLite[];
  onClose: () => void;
}

const toInput = (d: Date) => format(d, 'yyyy-MM-dd');

export default function ClientMeetingsPrint({ clientName, meetings, onClose }: Props) {
  const { data: mkt } = useQuery<{ settings: { businessName: string; details: string; logoUrl: string } }>({
    queryKey: ['marketing-settings'],
    queryFn: () => api.get('/marketing/settings').then((r) => r.data),
  });
  const sorted = useMemo(() => [...meetings].sort((a, b) => +new Date(a.date) - +new Date(b.date)), [meetings]);
  const [withSubject, setWithSubject] = useState(true);
  const [withFuture, setWithFuture] = useState(false);
  const [from, setFrom] = useState(sorted[0] ? toInput(new Date(sorted[0].date)) : '');
  const [to, setTo] = useState(toInput(new Date()));

  useEffect(() => {
    document.body.style.overflow = 'hidden';
    const title = document.title;
    // The file name the browser suggests when saving as PDF.
    document.title = `פגישות - ${clientName}`;
    return () => { document.body.style.overflow = ''; document.title = title; };
  }, [clientName]);

  const rows = sorted.filter((m) => {
    const d = toInput(new Date(m.date));
    if (from && d < from) return false;
    if (!withFuture && to && d > to) return false;
    return true;
  });
  const business = mkt?.settings.businessName || 'יהושע כהן — אסטרטגיה וליווי לעמותות';

  return (
    <div className="fixed inset-0 z-50 bg-slate-100 flex flex-col" dir="rtl">
      {/* Only the sheet is printed: the app around it and this toolbar are hidden. */}
      <style>{`@media print {
        @page { size: A4; margin: 14mm; }
        html, body { background: #fff !important; }
        body * { visibility: hidden !important; }
        #meetings-sheet, #meetings-sheet * { visibility: visible !important; }
        #meetings-sheet { position: absolute; inset: 0 auto auto 0; width: 100%; box-shadow: none !important; border-radius: 0 !important; margin: 0 !important; }
      }`}</style>

      <div className="print:hidden bg-white border-b shadow-sm px-4 py-3 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <button onClick={onClose} className="flex items-center gap-1.5 text-slate-500 hover:text-slate-800 text-sm"><X className="w-4 h-4" /> חזרה</button>
          <button onClick={() => window.print()} className="btn-primary text-sm"><Printer className="w-4 h-4" /> הפקת PDF / הדפסה</button>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-700">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={withSubject} onChange={(e) => setWithSubject(e.target.checked)} className="accent-primary-600 w-4 h-4" /> עם נושא הפגישה
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={withFuture} onChange={(e) => setWithFuture(e.target.checked)} className="accent-primary-600 w-4 h-4" /> כולל פגישות עתידיות
          </label>
          <span className="flex items-center gap-1.5">מתאריך <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input py-1 px-2 w-auto text-sm" /></span>
          {!withFuture && <span className="flex items-center gap-1.5">עד <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="input py-1 px-2 w-auto text-sm" /></span>}
        </div>
        <p className="text-xs text-slate-400">בחלון שייפתח בוחרים "שמירה כ־PDF" כדי לקבל קובץ לשליחה ללקוח, או מדפסת כדי להדפיס.</p>
      </div>

      <div className="flex-1 overflow-y-auto py-6 px-3 flex justify-center">
        <div id="meetings-sheet" className="bg-white shadow-xl w-full max-w-2xl rounded-2xl overflow-hidden" style={{ fontFamily: "Arial, 'Arial Hebrew', sans-serif" }}>
          <div style={{ background: '#0a1e3c', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' } as any} className="px-8 py-6 text-white">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xl font-bold">רשימת פגישות</div>
                <div className="text-sm opacity-80 mt-1">{business}</div>
              </div>
              {mkt?.settings.logoUrl && <img src={mkt.settings.logoUrl} alt="" className="h-12 object-contain bg-white rounded-lg px-2 py-1" />}
            </div>
          </div>

          <div className="px-8 py-5 grid grid-cols-3 gap-4 text-sm border-b border-slate-100">
            <div><div className="text-slate-400 text-xs">לקוח</div><div className="font-semibold text-slate-900">{clientName}</div></div>
            <div><div className="text-slate-400 text-xs">מספר פגישות</div><div className="font-semibold text-slate-900">{rows.length}</div></div>
            <div><div className="text-slate-400 text-xs">הופק בתאריך</div><div className="font-semibold text-slate-900">{format(new Date(), 'dd/MM/yyyy')}</div></div>
          </div>

          <div className="px-8 py-5">
            {rows.length === 0 ? <p className="text-center text-slate-400 py-8 text-sm">אין פגישות בתקופה שנבחרה</p> : (
              <table className="w-full text-sm" style={{ borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' } as any}>
                    <th className="text-right font-semibold text-slate-600 px-3 py-2 w-12">#</th>
                    <th className="text-right font-semibold text-slate-600 px-3 py-2">תאריך</th>
                    {withSubject && <th className="text-right font-semibold text-slate-600 px-3 py-2">נושא</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m, i) => (
                    <tr key={m.id} style={{ borderBottom: '1px solid #e2e8f0', breakInside: 'avoid' }}>
                      <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                      <td className="px-3 py-2 font-medium text-slate-900" dir="ltr" style={{ textAlign: 'right' }}>{format(new Date(m.date), 'dd/MM/yyyy')}</td>
                      {withSubject && <td className="px-3 py-2 text-slate-700">{m.type}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {mkt?.settings.details && <div className="px-8 pb-6 text-xs text-slate-400 text-center">{business} · {mkt.settings.details}</div>}
        </div>
      </div>
    </div>
  );
}
