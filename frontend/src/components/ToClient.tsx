import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../services/api';

interface Props {
  url: string; // the endpoint that turns this person into a client
  clientId: string | null | undefined; // the client card they already have
  email?: string | null;
}

// Turns a lead or a mailing contact into a client with the details already on file, or leads to the
// client card they already have.
export default function ToClient({ url, clientId, email }: Props) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [welcome, setWelcome] = useState(true);
  const [busy, setBusy] = useState(false);

  const convert = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(url, { welcome });
      toast.success(data.existed ? 'כבר היה כרטיס לקוח, והליד חובר אליו' : 'נפתח כרטיס לקוח');
      for (const key of ['leads', 'lead-activities', 'clients', 'contact', 'contacts']) qc.invalidateQueries({ queryKey: [key] });
      navigate(`/clients/${data.clientId}`);
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'ההמרה ללקוח נכשלה');
      setBusy(false);
    }
  };

  if (clientId) {
    return (
      <button type="button" onClick={() => navigate(`/clients/${clientId}`)} className="btn-secondary w-full justify-center">
        כבר לקוח שלך · לכרטיס הלקוח
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <button type="button" onClick={convert} disabled={busy} className="btn-primary w-full justify-center">
        <Users className="w-4 h-4" /> {busy ? 'פותח כרטיס...' : 'להפוך ללקוח'}
      </button>
      {email && (
        <label className="flex items-center gap-2 text-sm text-slate-600 px-1">
          <input type="checkbox" checked={welcome} onChange={(e) => setWelcome(e.target.checked)} className="accent-primary-600" />
          לשלוח מייל "ברוך הבא"
        </label>
      )}
    </div>
  );
}
