// Whether the client's account adds up: the running totals against the meetings, charges and payments.
// Shown only when something is off, with the reason in plain words and a button to set it right.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { AlertTriangle, Loader2, Wrench } from 'lucide-react';
import api from '../../services/api';

type Issue =
  | { kind: 'total'; recorded: number; expected: number; diff: number }
  | { kind: 'paid'; recorded: number; expected: number; diff: number }
  | { kind: 'undecided'; count: number; dates: string[]; price: number | null }
  | { kind: 'dupMeetings'; dates: string[] }
  | { kind: 'dupPayments'; items: { date: string; amount: number }[] };

export interface AccountCheckResult {
  clientId: string;
  clientName: string;
  perMeeting: boolean;
  recorded: { total: number; paid: number };
  computed: { total: number; paid: number; meetingSum: number; chargesSum: number; chargedCount: number; meetingsCount: number };
  issues: Issue[];
}

export const ils = (n: number) => `₪${(Math.round(n * 100) / 100).toLocaleString('he-IL')}`;
const d = (iso: string) => { const [y, m, dd] = iso.slice(0, 10).split('-'); return `${+dd}/${+m}/${y}`; };

export default function AccountCheck({ clientId }: { clientId: string }) {
  const qc = useQueryClient();
  const [fixing, setFixing] = useState(false);
  const { data } = useQuery<AccountCheckResult>({
    queryKey: ['account-check', clientId],
    queryFn: () => api.get(`/payments/${clientId}/check`).then((r) => r.data),
  });
  if (!data || data.issues.length === 0) return null;

  const total = data.issues.find((i) => i.kind === 'total') as Extract<Issue, { kind: 'total' }> | undefined;
  const paid = data.issues.find((i) => i.kind === 'paid') as Extract<Issue, { kind: 'paid' }> | undefined;
  const undecided = data.issues.find((i) => i.kind === 'undecided') as Extract<Issue, { kind: 'undecided' }> | undefined;
  const dupM = data.issues.find((i) => i.kind === 'dupMeetings') as Extract<Issue, { kind: 'dupMeetings' }> | undefined;
  const dupP = data.issues.find((i) => i.kind === 'dupPayments') as Extract<Issue, { kind: 'dupPayments' }> | undefined;
  const c = data.computed;
  const fixable = !!(total || paid);
  const balanceNow = data.recorded.total - data.recorded.paid;
  const balanceFixed = (total ? c.total : data.recorded.total) - (paid ? c.paid : data.recorded.paid);

  const fix = async () => {
    if (!confirm(`לתקן את החשבון של ${data.clientName}?\n\nהיתרה תשתנה מ־${ils(balanceNow)} ל־${ils(balanceFixed)}.\nהסכומים יחושבו מחדש מהפגישות שחויבו, מהחיובים הנוספים ומהתשלומים שהתקבלו.`)) return;
    setFixing(true);
    try {
      await api.post(`/payments/${clientId}/fix`);
      toast.success('החשבון תוקן');
      for (const queryKey of [['account-check', clientId], ['payment', clientId], ['client', clientId], ['clients'], ['accounting'], ['receivables'], ['dashboard'], ['account-checks']]) qc.invalidateQueries({ queryKey });
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'התיקון נכשל');
    } finally {
      setFixing(false);
    }
  };

  return (
    <div className="card border-2 border-amber-300 bg-amber-50/60">
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0 space-y-3 text-sm text-slate-800">
          <p className="font-bold text-amber-900">בדיקת חשבון: משהו לא מסתדר</p>

          {total && (
            <div>
              <p className="font-semibold">הסכום לתשלום לא תואם לפגישות ולחיובים</p>
              <p className="text-slate-600 mt-0.5">
                לפי מה שרשום: {c.chargedCount} פגישות שחויבו ({ils(c.meetingSum)}){c.chargesSum ? ` + חיובים נוספים (${ils(c.chargesSum)})` : ''} = <b>{ils(c.total)}</b>.
                {' '}אבל בחשבון כתוב <b>{ils(total.recorded)}</b>, {total.diff > 0 ? `${ils(total.diff)} יותר` : `${ils(-total.diff)} פחות`} ממה שצריך.
              </p>
              <p className="text-xs text-slate-500 mt-0.5">בדרך כלל זה קורה כשהסכום הכולל הוקלד ביד, ואחר כך נוספו פגישות מעליו.</p>
            </div>
          )}

          {paid && (
            <div>
              <p className="font-semibold">הסכום ששולם לא תואם לתשלומים שנרשמו</p>
              <p className="text-slate-600 mt-0.5">
                סך התשלומים שהתקבלו: <b>{ils(paid.expected)}</b>, אבל בחשבון כתוב ששולמו <b>{ils(paid.recorded)}</b>.
              </p>
            </div>
          )}

          {fixable && (
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={fix} disabled={fixing} className="btn-primary text-sm">
                {fixing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wrench className="w-4 h-4" />} תקן את החשבון
              </button>
              <span className="text-xs text-slate-600">היתרה תהיה {ils(balanceFixed)} במקום {ils(balanceNow)}</span>
            </div>
          )}

          {undecided && (
            <div>
              <p className="font-semibold">{undecided.count === 1 ? 'פגישה אחת שעברה עוד לא חויבה' : `${undecided.count} פגישות שעברו עוד לא חויבו`}</p>
              <p className="text-slate-600 mt-0.5">
                {undecided.dates.map(d).join(', ')}. הן <b>לא נכללות</b> בחשבון עד שתחליט עליהן
                {undecided.price ? ` (אם יחויבו ב־${ils(undecided.price)}, יתווספו ${ils(undecided.price * undecided.count)})` : ''}.
                {' '}מחליטים ברשימה "פגישות שעוד לא הוחלט עליהן" בלשונית הפגישות.
              </p>
            </div>
          )}

          {dupM && (
            <div>
              <p className="font-semibold">ייתכן שפגישה נרשמה פעמיים</p>
              <p className="text-slate-600 mt-0.5">אותו יום ואותה שעה מופיעים יותר מפעם אחת: {dupM.dates.map((x) => `${d(x)} ${x.slice(11)}`).join(', ')}. אם זו כפילות, מוחקים אחת מהן בלשונית הפגישות, והחיוב שלה יורד מהחשבון.</p>
            </div>
          )}

          {dupP && (
            <div>
              <p className="font-semibold">ייתכן שתשלום נרשם פעמיים</p>
              <p className="text-slate-600 mt-0.5">{dupP.items.map((x) => `${ils(x.amount)} ב־${d(x.date)}`).join(', ')} מופיע יותר מפעם אחת. אם זו כפילות, מוחקים אחד מהם בלשונית התשלומים.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// On the payments page: every client whose account does not add up, each linked to their card.
export function AccountsOffList() {
  const { data } = useQuery<AccountCheckResult[]>({
    queryKey: ['account-checks'],
    queryFn: () => api.get('/payments/checks/all').then((r) => r.data),
  });
  if (!data || data.length === 0) return null;
  return (
    <div className="card border-2 border-amber-300 bg-amber-50/60">
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="font-bold text-amber-900 text-sm">{data.length === 1 ? 'לקוח אחד שהחשבון שלו לא מסתדר' : `${data.length} לקוחות שהחשבון שלהם לא מסתדר`}</p>
          <p className="text-xs text-slate-600 mt-0.5">בכרטיס של כל אחד מוסבר מה הפער, ויש כפתור לתיקון.</p>
          <div className="mt-2 divide-y divide-amber-200/70">
            {data.map((r) => {
              const now = r.recorded.total - r.recorded.paid;
              const fixed = (r.issues.some((i) => i.kind === 'total') ? r.computed.total : r.recorded.total) - (r.issues.some((i) => i.kind === 'paid') ? r.computed.paid : r.recorded.paid);
              return (
                <a key={r.clientId} href={`/clients/${r.clientId}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:underline">
                  <span className="font-medium text-slate-800 truncate">{r.clientName}</span>
                  <span className="text-xs text-slate-600 flex-shrink-0">יתרה רשומה {ils(now)} · לפי החישוב {ils(fixed)}</span>
                </a>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
