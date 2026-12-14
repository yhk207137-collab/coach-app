import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Copy, Mail, MessageCircle, FileDown, Eye, X, RefreshCw, Trash2 } from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { Client } from '../../types';
import { answerOf, QAnswers, QDefinition } from '../Questionnaire/Fill';

// The intro questionnaire for this client: send the personal link, see when it was opened and answered,
// read the answers and download them as PDF. The answers also reach the owner's email with the PDF.

interface Q {
  id: string;
  kind: 'business' | 'nonprofit';
  label: string;
  count: number;
  status: 'SENT' | 'OPENED' | 'SUBMITTED';
  answered: number;
  link: string;
  openedAt?: string | null;
  submittedAt?: string | null;
  emailedAt?: string | null;
  emailError?: string | null;
  createdAt: string;
}

const when = (d?: string | null) => (d ? format(new Date(d), 'd/M/yyyy HH:mm') : '');

function waLink(phone: string | null | undefined, text: string) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `972${digits.slice(1)}`;
  return digits.length >= 11 ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
}

const ABOUT = { business: 'שאלון היכרות קצר על העסק, הלקוחות והמטרות', nonprofit: 'שאלון היכרות קצר על העמותה, המוטבים, התורמים והמטרות' };
const inviteText = (client: Client, q: Q) =>
  `שלום ${client.fullName.trim().split(/\s+/)[0]},\nלפני פגישת האפיון שלנו, ריכזתי ${ABOUT[q.kind]}. כך הפגישה תתחיל מנקודה מתקדמת.\nאפשר למלא בכמה פעמים, התשובות נשמרות.\n${q.link}`;

export default function IntroQuestionnaire({ client }: { client: Client }) {
  const qc = useQueryClient();
  const key = ['questionnaires', client.id];
  const { data: list = [] } = useQuery<Q[]>({ queryKey: key, queryFn: () => api.get(`/questionnaires/client/${client.id}`).then((r) => r.data) });
  const [busy, setBusy] = useState('');
  const [viewing, setViewing] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const q = list[0];

  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    try { await fn(); } catch (e: any) { toast.error(e?.response?.data?.error || 'משהו השתבש', { duration: 8000 }); } finally { setBusy(''); }
  };

  const create = (kind: Q['kind'], fresh = false) => run('create', async () => {
    await api.post('/questionnaires', { clientId: client.id, kind, fresh });
    await refresh();
    toast.success('הקישור מוכן. שלחו אותו ללקוח.');
  });
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(q.link); toast.success('הקישור הועתק'); }
    catch { window.prompt('העתיקו את הקישור:', q.link); }
  };
  // Opens the owner's own email app with the message written: works even when the system cannot send mail.
  const mailto = (x: Q) => `mailto:${client.email ? encodeURIComponent(client.email) : ''}?subject=${encodeURIComponent(x.kind === 'nonprofit' ? 'שאלון היכרות לעמותה' : 'שאלון היכרות לעסק')}&body=${encodeURIComponent(inviteText(client, x).replace(x.link, `\n${x.link}\n`))}`;
  const emailClient = () => run('email', async () => {
    await api.post(`/questionnaires/${q.id}/email-client`);
    toast.success(`השאלון נשלח למייל ${client.email}`);
  });
  const emailMe = () => run('me', async () => {
    await api.post(`/questionnaires/${q.id}/email-me`);
    await refresh();
    toast.success('התשובות נשלחו למייל שלך עם PDF');
  });
  const pdf = () => run('pdf', async () => {
    const r = await api.get(`/questionnaires/${q.id}/pdf`, { responseType: 'blob' });
    const url = URL.createObjectURL(r.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `שאלון היכרות - ${client.businessName || client.fullName}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
  const remove = () => {
    if (!window.confirm('למחוק את השאלון והתשובות שלו? הקישור שנשלח יפסיק לעבוד.')) return;
    run('delete', async () => { await api.delete(`/questionnaires/${q.id}`); await refresh(); });
  };

  const status = !q ? '' : q.status === 'SUBMITTED'
    ? `${q.label}: התקבל ${when(q.submittedAt)} · ${q.answered} מתוך ${q.count} תשובות`
    : q.status === 'OPENED'
      ? `${q.label}: נפתח ${when(q.openedAt)}${q.answered ? ` · מולאו ${q.answered} מתוך ${q.count} (עוד לא נשלח)` : ''}`
      : `${q.label}: נוצר ${when(q.createdAt)} · עוד לא נפתח`;

  return (
    <div className="card" data-intro-questionnaire>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary-50 text-primary-600 flex items-center justify-center"><ClipboardList className="w-5 h-5" /></div>
          <div>
            <h3 className="font-bold text-slate-900">שאלון היכרות לפני פגישת אפיון</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {q ? status : 'יש שני שאלונים: לעסק ולעמותה. הלקוח ממלא בקישור אישי, והתשובות מגיעות לכאן ולמייל שלך כ-PDF.'}
            </p>
            {q?.status === 'SUBMITTED' && q.emailError && <p className="text-xs text-red-600 mt-1">המייל אליך לא נשלח: {q.emailError}</p>}
          </div>
        </div>

        <div className="flex gap-2 flex-wrap">
          {!q && <>
            <button onClick={() => create('business')} disabled={!!busy} className="btn-primary text-xs"><ClipboardList className="w-3.5 h-3.5" /> שאלון לעסק</button>
            <button onClick={() => create('nonprofit')} disabled={!!busy} className="btn-primary text-xs"><ClipboardList className="w-3.5 h-3.5" /> שאלון לעמותה</button>
          </>}
          {q && q.status === 'SUBMITTED' && <>
            <button onClick={() => setViewing(q.id)} className="btn-primary text-xs"><Eye className="w-3.5 h-3.5" /> התשובות</button>
            <button onClick={pdf} disabled={!!busy} className="btn-secondary text-xs"><FileDown className="w-3.5 h-3.5" /> {busy === 'pdf' ? 'מכין...' : 'PDF'}</button>
            <button onClick={emailMe} disabled={!!busy} className="btn-secondary text-xs"><Mail className="w-3.5 h-3.5" /> {busy === 'me' ? 'שולח...' : 'למייל שלי'}</button>
          </>}
          {q && <>
            <a href={waLink(client.phone, inviteText(client, q))} target="_blank" rel="noopener noreferrer"
              title={client.phone ? `נפתחת שיחה עם ${client.phone} וההודעה כבר כתובה. נשאר ללחוץ שליחה.` : 'אין טלפון ללקוח: בוואטסאפ בוחרים למי לשלוח'}
              className={q.status === 'SUBMITTED' ? 'btn-secondary text-xs' : 'btn text-xs bg-[#25D366] hover:bg-[#1ebe5b] text-white'}>
              <MessageCircle className="w-3.5 h-3.5" /> {q.status === 'SUBMITTED' ? 'קישור בוואטסאפ' : client.phone ? 'שליחה בוואטסאפ' : 'שליחה בוואטסאפ (בחירת איש קשר)'}
            </a>
            <a href={mailto(q)} className="btn-secondary text-xs" title="נפתח המייל שלך עם ההודעה והקישור כבר כתובים"><Mail className="w-3.5 h-3.5" /> מהמייל שלי</a>
            {client.email && <button onClick={emailClient} disabled={!!busy} className="btn-secondary text-xs" title={`המערכת שולחת ל-${client.email} מייל מעוצב עם כפתור לשאלון`}><Mail className="w-3.5 h-3.5" /> {busy === 'email' ? 'שולח...' : 'שליחה מהמערכת'}</button>}
            <button onClick={copyLink} className="btn-secondary text-xs"><Copy className="w-3.5 h-3.5" /> העתקת קישור</button>
            <button onClick={() => create(q.kind === 'business' ? 'nonprofit' : 'business')} disabled={!!busy} className="btn-ghost text-xs" title="שאלון מהסוג השני לאותו לקוח"><ClipboardList className="w-3.5 h-3.5" /> {q.kind === 'business' ? 'שאלון לעמותה' : 'שאלון לעסק'}</button>
            {q.status === 'SUBMITTED' && <button onClick={() => create(q.kind, true)} disabled={!!busy} className="btn-ghost text-xs" title="שאלון חדש וריק מאותו סוג"><RefreshCw className="w-3.5 h-3.5" /> שאלון חדש</button>}
            <button onClick={remove} disabled={!!busy} className="btn-ghost text-xs text-red-500" title="מחיקת השאלון"><Trash2 className="w-3.5 h-3.5" /></button>
          </>}
        </div>
      </div>
      {list.length > 1 && (
        <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap gap-2 text-xs text-slate-500">
          שאלונים קודמים:
          {list.slice(1).map((o) => (
            <button key={o.id} onClick={() => setViewing(o.id)} className="underline hover:text-slate-800">
              {o.label}: {o.status === 'SUBMITTED' ? `התקבל ${when(o.submittedAt)}` : `נוצר ${when(o.createdAt)} (לא נשלח)`}
            </button>
          ))}
        </div>
      )}
      {viewing && <AnswersModal id={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function AnswersModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useQuery<{ answers: QAnswers | null; definition: QDefinition; answered: number; submittedAt?: string; client: { fullName: string; businessName?: string } }>({
    queryKey: ['questionnaire', id],
    queryFn: () => api.get(`/questionnaires/${id}`).then((r) => r.data),
  });
  const ans: QAnswers = { biz: '', name: '', a: {}, ...(data?.answers || {}) };
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-3xl my-8 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between p-5 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl">
          <div>
            <h2 className="font-bold text-lg text-slate-900">{data?.definition.title || 'שאלון היכרות'}{ans.biz ? `: ${ans.biz}` : ''}</h2>
            {data && <p className="text-xs text-slate-500 mt-0.5">{ans.name || data.client.fullName} · {data.answered} מתוך {data.definition.count} תשובות{data.submittedAt ? ` · ${when(data.submittedAt)}` : ''}</p>}
          </div>
          <button onClick={onClose} className="btn-ghost p-1.5" aria-label="סגירה"><X className="w-5 h-5" /></button>
        </div>
        {!data ? (
          <div className="py-16 text-center text-slate-400">טוען...</div>
        ) : (
          <div className="p-5 space-y-6">
            {data.definition.parts.map((p) => (
              <div key={p.t}>
                <h3 className="font-bold text-primary-700 border-b border-primary-100 pb-1 mb-3">{p.t}</h3>
                <div className="space-y-4">
                  {p.q.map((it) => {
                    const a = answerOf(it, ans);
                    return (
                      <div key={it.n}>
                        <p className="text-sm font-semibold text-slate-800">{it.n}. {it.t}{it.k ? <span className="badge bg-primary-50 text-primary-700 mr-2">שאלת מפתח</span> : null}</p>
                        <p className={a ? 'text-sm text-slate-700 whitespace-pre-wrap mt-1' : 'text-sm text-slate-300 mt-1'}>{a || 'לא נענה'}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
