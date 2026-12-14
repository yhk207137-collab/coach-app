import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import './questionnaire.css';

// The intro questionnaire the client opens from the personal link (/q/<token>). No login.

export interface QItem { n: number; t: string; k?: 1; h?: string; nt?: string; o?: string[]; x?: string }
export interface QPart { t: string; w: string; nt?: string; q: QItem[] }
export interface QDefinition { title: string; subtitle: string; count: number; parts: QPart[] }
export type QAnswers = { biz: string; name: string; a: Record<string, string | boolean> };

const PHONE = '972504167903';
const PHONE_SHOWN = '050-4167903';
const BASE = (import.meta.env.VITE_API_URL || '/api') + '/public/q';

const short = (t: string) => { const i = t.indexOf('?'); return i > 0 ? t.slice(0, i + 1) : t; };

export function answerOf(q: QItem, ans: QAnswers) {
  const a = ans.a || {};
  const text = String(a[`q${q.n}`] || '').trim();
  if (!q.o) return text;
  const picked = q.o.filter((_, i) => a[`q${q.n}_${i}`] === true);
  return [picked.join(' / '), text].filter(Boolean).join(' | ');
}

function buildText(def: QDefinition, ans: QAnswers) {
  let out = `${def.title}\n`;
  if (ans.biz.trim()) out += `העסק: ${ans.biz.trim()}\n`;
  if (ans.name.trim()) out += `ממלא: ${ans.name.trim()}\n`;
  def.parts.forEach((s) => {
    const rows = s.q.map((q) => { const a = answerOf(q, ans); return a ? `${q.n}. ${short(q.t)}\n${a}\n` : ''; }).filter(Boolean);
    if (rows.length) out += `\n*${s.t}*\n${rows.join('\n')}`;
  });
  return out;
}

const Key = ({ k }: { k?: 1 }) => (k ? <> <span className="key">שאלת מפתח</span></> : null);

export default function FillQuestionnaire() {
  const { token = '' } = useParams();
  const storeKey = `intro-brief-${token}`;
  const [def, setDef] = useState<QDefinition | null>(null);
  const [ans, setAns] = useState<QAnswers>({ biz: '', name: '', a: {} });
  const [state, setState] = useState<'loading' | 'missing' | 'ready'>('loading');
  const [saved, setSaved] = useState('');
  const [msg, setMsg] = useState<{ t: string; c?: 'ok' | 'err' }>({ t: '' });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [showAlt, setShowAlt] = useState(false);
  const timer = useRef<number>();
  const bizRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.dir = 'rtl';
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;700;800&display=swap';
    document.head.appendChild(link);
    return () => { link.remove(); };
  }, []);

  useEffect(() => {
    axios.get(`${BASE}/${encodeURIComponent(token)}`).then(({ data }) => {
      setDef(data.definition);
      document.title = data.definition.title;
      let start: QAnswers = data.answers;
      try {
        const local = JSON.parse(localStorage.getItem(storeKey) || 'null') as QAnswers | null;
        const count = (x: QAnswers) => Object.values(x.a || {}).filter(Boolean).length;
        if (local && count(local) > count(start)) start = { ...start, ...local };
      } catch { /* ignore */ }
      setAns(start);
      setSent(!!data.submittedAt);
      setState('ready');
    }).catch(() => setState('missing'));
  }, [token]);

  const answered = useMemo(() => (def ? def.parts.reduce((n, p) => n + p.q.filter((q) => answerOf(q, ans)).length, 0) : 0), [def, ans]);

  const update = (next: QAnswers) => {
    setAns(next);
    if (sent && !busy) setMsg({ t: 'שיניתם תשובה אחרי השליחה. כדי שהשינוי יגיע, שלחו שוב.' });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      try { localStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* ignore */ }
      axios.put(`${BASE}/${encodeURIComponent(token)}`, next).then(() => setSaved('נשמר')).catch(() => setSaved('נשמר בדפדפן'));
    }, 1200);
  };
  const setField = (k: 'biz' | 'name', v: string) => update({ ...ans, [k]: v });
  const setA = (id: string, v: string | boolean) => update({ ...ans, a: { ...ans.a, [id]: v } });

  const submit = async () => {
    if (busy || !def) return;
    if (!answered) { setMsg({ t: 'עוד לא מילאתם תשובות. אפשר להתחיל מהשאלות המסומנות.', c: 'err' }); return; }
    if (!ans.biz.trim()) { setMsg({ t: 'חסר שם העסק או הארגון, בראש השאלון.', c: 'err' }); bizRef.current?.focus(); return; }
    window.clearTimeout(timer.current);
    setBusy(true);
    setMsg({ t: 'התשובות נשלחות, זה לוקח כמה שניות.' });
    try {
      await axios.post(`${BASE}/${encodeURIComponent(token)}/submit`, ans);
      setSent(true);
      setShowAlt(false);
      setMsg({ t: 'התשובות התקבלו. תודה, נתראה בפגישה.', c: 'ok' });
    } catch {
      setShowAlt(true);
      setMsg({ t: 'השליחה לא הצליחה. התשובות שלכם עדיין כאן. נסו שוב, או שלחו בדרך אחרת.', c: 'err' });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!def) return;
    try { await navigator.clipboard.writeText(buildText(def, ans)); setMsg({ t: `התשובות הועתקו. הדביקו אותן בהודעה ל-${PHONE_SHOWN}.` }); }
    catch { setMsg({ t: 'ההעתקה לא הצליחה בדפדפן הזה. אפשר לשלוח בוואטסאפ.', c: 'err' }); }
  };

  if (state !== 'ready' || !def) {
    return <div className="qn" dir="rtl"><div className="center">{state === 'loading' ? 'טוען את השאלון...' : 'הקישור לשאלון לא נמצא. בקשו קישור חדש.'}</div></div>;
  }

  const goLabel = busy ? 'שולח...' : sent ? (msg.c === 'ok' ? 'נשלח' : 'שליחה מחדש') : showAlt ? 'לנסות שוב' : 'שליחת התשובות';

  return (
    <div className="qn" dir="rtl" lang="he">
      <header className="top"><div className="in">
        <div>
          <h1>{def.title}</h1>
          <p>{def.subtitle}</p>
        </div>
        <img className="mark" src="/brand/mark-light.png" alt="" />
      </div></header>

      <main className="sheet">
        <div className="prog" aria-live="polite">
          <span>{answered} מתוך {def.count} שאלות</span>
          <div className="bar"><i style={{ width: `${(answered / def.count) * 100}%` }} /></div>
          <span className="saved">{saved}</span>
        </div>

        <div className="intro">
          <p><b>שלום,</b><br />לפני שנפגש, ריכזתי כאן את הנושאים שנעבור עליהם בפגישה. המטרה היא להבין לעומק את העסק, את הקהל ואת מה שאתם רוצים להשיג, ומשם לבנות כיוון ברור לפרסום ולמיתוג.</p>
          <ul>
            <li>אין תשובות נכונות או לא נכונות. משפט קצר מספיק.</li>
            <li>אם משהו לא ידוע לכם, כתבו "לא יודע". גם זה מידע חשוב.</li>
            <li>בכל מקום שכתוב "לקוחות" אפשר לקרוא גם תורמים, מתפללים, חברים או משתמשים, לפי מה שמתאים לכם.</li>
            <li>השאלות שמסומנות <span className="key">שאלת מפתח</span> הן החשובות ביותר. אם הזמן קצר, תתחילו מהן.</li>
            <li>התשובות נשמרות אוטומטית, אז אפשר לעצור ולחזור אחר כך מאותו קישור. בסוף שולחים בלחיצה אחת.</li>
          </ul>
        </div>

        <div className="fields">
          <div><label htmlFor="f_biz">שם העסק או הארגון</label><input ref={bizRef} type="text" id="f_biz" autoComplete="organization" value={ans.biz} onChange={(e) => setField('biz', e.target.value)} /></div>
          <div><label htmlFor="f_name">ממלא השאלון ותפקידו</label><input type="text" id="f_name" autoComplete="name" value={ans.name} onChange={(e) => setField('name', e.target.value)} /></div>
        </div>

        <nav className="nav" aria-label="חלקי השאלון">
          {def.parts.map((s, i) => (
            <a key={i} href={`#part-${i + 1}`} onClick={(e) => { e.preventDefault(); document.getElementById(`part-${i + 1}`)?.scrollIntoView({ behavior: 'smooth' }); }}>
              {s.t.split(': ')[1]}
            </a>
          ))}
        </nav>

        <form onSubmit={(e) => e.preventDefault()} noValidate>
          {def.parts.map((s, i) => (
            <section key={i} id={`part-${i + 1}`}>
              <h2>{s.t}</h2>
              <p className="why">{s.w}</p>
              {s.nt && <p className="note">{s.nt}</p>}
              {s.q.map((q) => {
                const id = `q${q.n}`;
                return q.o ? (
                  <div className="q" key={id}>
                    <div className="lab" id={`${id}l`}>{q.n}. {q.t}<Key k={q.k} /></div>
                    <div className="opts" role="group" aria-labelledby={`${id}l`}>
                      {q.o.map((o, oi) => (
                        <label key={oi}><input type="checkbox" checked={ans.a[`${id}_${oi}`] === true} onChange={(e) => setA(`${id}_${oi}`, e.target.checked)} />{o}</label>
                      ))}
                    </div>
                    <p className="hint"><label htmlFor={id}>{q.x}</label></p>
                    <input type="text" id={id} value={String(ans.a[id] || '')} onChange={(e) => setA(id, e.target.value)} />
                  </div>
                ) : (
                  <div className="q" key={id}>
                    <label htmlFor={id}>{q.n}. {q.t}<Key k={q.k} /></label>
                    {q.h && <p className="hint">{q.h}</p>}
                    {q.nt && <p className="note">{q.nt}</p>}
                    <textarea id={id} rows={3} value={String(ans.a[id] || '')} onChange={(e) => setA(id, e.target.value)} />
                  </div>
                );
              })}
            </section>
          ))}
        </form>

        <div className="send">
          <h3>סיימתם? שולחים</h3>
          <p style={{ margin: 0 }}>אפשר לשלוח גם אם לא עניתם על הכול. מה שחסר, נשלים יחד בפגישה.</p>
          <div className="btns"><button className="btn pri" type="button" onClick={submit} disabled={busy || (sent && msg.c === 'ok')}>{goLabel}</button></div>
          <p className={`msg ${msg.c || ''}`} role="status">{msg.t}</p>
          {showAlt && (
            <div>
              <p className="hint">אפשר לשלוח בדרך אחרת:</p>
              <div className="btns">
                <a className="btn sec" href={`https://wa.me/${PHONE}?text=${encodeURIComponent(buildText(def, ans))}`} target="_blank" rel="noopener noreferrer">שליחה בוואטסאפ</a>
                <button className="btn sec" type="button" onClick={copy}>העתקת התשובות</button>
              </div>
            </div>
          )}
        </div>

        <footer className="foot">
          <img src="/brand/logo.png" alt="יהושע כהן, אסטרטגיה וליווי לעמותות" />
          <p dir="ltr">{PHONE_SHOWN}</p>
          <p>תודה. מה שלא ברור או לא ידוע, נשלים יחד בפגישה.</p>
        </footer>
      </main>
    </div>
  );
}
