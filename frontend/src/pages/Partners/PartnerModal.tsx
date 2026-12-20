// Adding or editing a person in the partnerships list.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, Loader2, Star } from 'lucide-react';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { Category, Partner, STAGES, Stage } from './shared';

interface Props {
  partner?: Partner;
  categoryId?: string;
  onClose: () => void;
  onSaved: (p: Partner) => void;
}

export default function PartnerModal({ partner, categoryId, onClose, onSaved }: Props) {
  const { data: cats = [] } = useQuery<Category[]>({ queryKey: ['partner-categories'], queryFn: () => api.get('/partners/categories').then((r) => r.data) });
  const [f, setF] = useState({
    name: partner?.name || '', org: partner?.org || '', role: partner?.role || '', phone: partner?.phone || '', email: partner?.email || '',
    categoryId: partner?.categoryId || categoryId || '', source: partner?.source || '', notes: partner?.notes || '',
    stage: (partner?.stage || 'TARGET') as Stage, hot: partner?.hot ?? true,
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) return toast.error('חסר שם');
    setBusy(true);
    try {
      const r = partner ? await api.put(`/partners/${partner.id}`, f) : await api.post('/partners', f);
      toast.success(partner ? 'נשמר' : 'נוסף לרשימה');
      onSaved(r.data);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'שגיאה בשמירה');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal animate-fade-in">
        <div className="modal-header">
          <h2 className="font-semibold text-slate-900">{partner ? 'עריכת פרטים' : 'שותף פוטנציאלי חדש'}</h2>
          <button onClick={onClose} className="btn-ghost p-1.5 rounded-lg"><X className="w-4 h-4" /></button>
        </div>
        <form onSubmit={submit} className="p-6 space-y-4" data-partner-form>
          <div>
            <label className="label">שם *</label>
            <input className="input" value={f.name} onChange={set('name')} placeholder="שם מלא" autoFocus data-f="name" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">מה הוא עושה</label><input className="input" value={f.role} onChange={set('role')} placeholder="רו״ח לעמותות" /></div>
            <div><label className="label">ארגון / משרד</label><input className="input" value={f.org} onChange={set('org')} /></div>
          </div>
          <div>
            <label className="label">תחום</label>
            <select className="input" value={f.categoryId} onChange={set('categoryId')} data-f="category">
              <option value="">— בלי תחום —</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">טלפון</label><input className="input" value={f.phone} onChange={set('phone')} inputMode="tel" dir="ltr" /></div>
            <div><label className="label">מייל</label><input className="input" value={f.email} onChange={set('email')} inputMode="email" dir="ltr" /></div>
          </div>
          <div><label className="label">איך הגעתי אליו / מי חיבר</label><input className="input" value={f.source} onChange={set('source')} placeholder="לדוגמה: הכרתי בכנס, המלצה של..." /></div>
          <div><label className="label">הערות</label><textarea className="input min-h-[70px] resize-none" value={f.notes} onChange={set('notes')} placeholder="למה הוא מעניין, מה אפשר להציע לו..." /></div>
          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className="label">שלב</label>
              <select className="input" value={f.stage} onChange={set('stage')}>
                {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </div>
            <button type="button" onClick={() => setF({ ...f, hot: !f.hot })}
              className={clsx('flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold', f.hot ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 text-slate-500')}>
              <Star className={clsx('w-4 h-4', f.hot && 'fill-amber-400 text-amber-500')} />{f.hot ? 'שמתי עליו יד' : 'סימון כחשוב'}
            </button>
          </div>
          <div className="flex gap-3 pt-2">
            <button type="submit" disabled={busy} className="btn-primary flex-1 justify-center py-2.5">{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : partner ? 'שמירה' : 'הוספה'}</button>
            <button type="button" onClick={onClose} className="btn-secondary px-6">ביטול</button>
          </div>
        </form>
      </div>
    </div>
  );
}
