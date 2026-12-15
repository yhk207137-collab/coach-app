// "עוד" on the phone: every page of the system as large buttons, in the same groups as the side menu.
import { Link, useNavigate } from 'react-router-dom';
import { Bell, Settings, Smartphone, LogOut, ChevronLeft } from 'lucide-react';
import { GROUPS } from '../components/navItems';
import { useAuthStore } from '../store/auth';
import { runsFromHomeScreen } from './Install';

const Tile = ({ to, icon: Icon, label }: { to: string; icon: any; label: string }) => (
  <Link to={to} className="flex flex-col items-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-1 py-3.5 text-center text-[13px] font-semibold leading-tight text-slate-800 shadow-sm active:scale-95 transition-transform">
    <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary-50 text-primary-700"><Icon className="h-5 w-5" /></span>
    {label}
  </Link>
);

export default function MorePage() {
  const { clearAuth } = useAuthStore();
  const navigate = useNavigate();
  return (
    <div className="space-y-6">
      <h1 className="page-title">כל המערכת</h1>
      {GROUPS.map((g) => (
        <section key={g.key}>
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-bold text-slate-500"><g.icon className="h-4 w-4" />{g.label}</h2>
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
            {g.items.map((i) => <Tile key={i.to} {...i} />)}
          </div>
        </section>
      ))}
      <section className="card divide-y divide-slate-100 p-0">
        {[
          { to: '/alerts', icon: Bell, label: 'התראות' },
          { to: '/settings', icon: Settings, label: 'הגדרות' },
          ...(runsFromHomeScreen() ? [] : [{ to: '/install', icon: Smartphone, label: 'הוספה למסך הבית' }]),
        ].map(({ to, icon: Icon, label }) => (
          <Link key={to} to={to} className="flex items-center gap-3 px-4 py-3.5 text-sm font-semibold text-slate-800">
            <Icon className="h-5 w-5 text-slate-400" /><span className="flex-1">{label}</span><ChevronLeft className="h-4 w-4 text-slate-300" />
          </Link>
        ))}
        <button type="button" onClick={() => { clearAuth(); navigate('/login'); }} className="flex w-full items-center gap-3 px-4 py-3.5 text-sm font-semibold text-red-600">
          <LogOut className="h-5 w-5" /><span className="flex-1 text-right">יציאה</span>
        </button>
      </section>
    </div>
  );
}
