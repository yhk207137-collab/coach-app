import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Building2, Phone, Mail, ChevronLeft, Trash2, HandCoins } from 'lucide-react';
import { useLinkFlag } from '../../hooks/useLinkFlag';
import api from '../../services/api';
import { Client, ClientStatus } from '../../types';
import toast from 'react-hot-toast';
import ClientModal from './ClientModal';
import clsx from 'clsx';
import { RecordReceivedModal, balanceOf, ils, useMoneyRefresh } from '../Payments/received';

const statusLabel: Record<ClientStatus, string> = { ACTIVE: 'פעיל', FROZEN: 'מוקפא', ENDED: 'הסתיים' };
const statusClass: Record<ClientStatus, string> = {
  ACTIVE: 'status-active', FROZEN: 'status-frozen', ENDED: 'status-ended',
};

export default function ClientsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ClientStatus | ''>('ACTIVE');
  const [showModal, setShowModal] = useLinkFlag('new');

  const [confirmDelete, setConfirmDelete] = useState<Client | null>(null);
  const [receiving, setReceiving] = useState<Client | null>(null);
  const refreshMoney = useMoneyRefresh();

  const { data: clients = [], isLoading } = useQuery<Client[]>({
    queryKey: ['clients', statusFilter],
    queryFn: () => api.get(`/clients${statusFilter ? `?status=${statusFilter}` : ''}`).then(r => r.data),
  });

  const deleteClient = useMutation({
    mutationFn: (id: string) => api.delete(`/clients/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['clients'] }); toast.success('הלקוח נמחק'); setConfirmDelete(null); },
    onError: () => toast.error('שגיאה במחיקה'),
  });

  const filtered = clients.filter(c =>
    c.fullName.toLowerCase().includes(search.toLowerCase()) ||
    (c.email || '').toLowerCase().includes(search.toLowerCase()) ||
    (search.replace(/\D/g, '').length > 2 && (c.phone || '').replace(/\D/g, '').includes(search.replace(/\D/g, ''))) ||
    c.businessName?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">לקוחות</h1>
          <p className="page-subtitle">{clients.length} לקוחות</p>
        </div>
        <button onClick={() => setShowModal(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> לקוח חדש
        </button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 mb-6">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
          <input className="input pr-9" placeholder="חיפוש..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        {(['', 'ACTIVE', 'FROZEN', 'ENDED'] as const).map(s => (
          <button key={s} onClick={() => setStatusFilter(s)}
            className={clsx('btn text-sm', statusFilter === s ? 'btn-primary' : 'btn-secondary')}>
            {s === '' ? 'הכל' : statusLabel[s]}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="card p-0 overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-16">
            <div className="w-7 h-7 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 text-slate-400">
            <p className="text-lg font-medium">אין לקוחות</p>
            <p className="text-sm mt-1">לחץ על "לקוח חדש" להוספה</p>
          </div>
        ) : (
          <table className="w-full">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                <th className="table-header">שם</th>
                <th className="table-header hidden md:table-cell">עסק</th>
                <th className="table-header hidden lg:table-cell">טלפון</th>
                <th className="table-header hidden lg:table-cell">פגישות</th>
                <th className="table-header hidden sm:table-cell">יתרה</th>
                <th className="table-header">סטטוס</th>
                <th className="table-header w-8" />
              </tr>
            </thead>
            <tbody>
              {filtered.map(client => (
                <tr key={client.id} className="table-row cursor-pointer" onClick={() => navigate(`/clients/${client.id}`)}>
                  <td className="table-cell">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 bg-primary-100 rounded-lg flex items-center justify-center text-xs font-bold text-primary-700 flex-shrink-0">
                        {client.fullName[0]}
                      </div>
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900">{client.fullName}</p>
                        <p className="text-xs text-slate-500 hidden sm:flex items-center gap-1">
                          {client.email ? <><Mail className="w-3 h-3" />{client.email}</> : client.phone ? <><Phone className="w-3 h-3" /><span dir="ltr">{client.phone}</span></> : null}
                        </p>
                        {balanceOf(client) !== 0 && (
                          <p className={clsx('text-xs font-medium sm:hidden', balanceOf(client) > 0 ? 'text-red-600' : 'text-emerald-700')}>
                            {balanceOf(client) > 0 ? `יתרה ${ils(balanceOf(client))}` : `${ils(-balanceOf(client))} זכות`}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="table-cell hidden md:table-cell">
                    {client.businessName ? (
                      <span className="flex items-center gap-1 text-slate-600">
                        <Building2 className="w-3.5 h-3.5 text-slate-400" />{client.businessName}
                      </span>
                    ) : '—'}
                  </td>
                  <td className="table-cell hidden lg:table-cell">
                    {client.phone ? (
                      <span className="flex items-center gap-1 text-slate-600 dir-ltr" dir="ltr">
                        <Phone className="w-3.5 h-3.5 text-slate-400" />{client.phone}
                      </span>
                    ) : '—'}
                  </td>
                  <td className="table-cell hidden lg:table-cell text-slate-600">
                    {client._count?.meetings ?? 0}
                  </td>
                  <td className="table-cell hidden sm:table-cell whitespace-nowrap">
                    {balanceOf(client) > 0
                      ? <span className="font-medium text-red-600">{ils(balanceOf(client))}</span>
                      : balanceOf(client) < 0
                        ? <span className="font-medium text-emerald-700">{ils(-balanceOf(client))} זכות</span>
                        : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="table-cell">
                    <span className={statusClass[client.status]}>{statusLabel[client.status]}</span>
                  </td>
                  <td className="table-cell" onClick={e => e.stopPropagation()}>
                    <div className="flex items-center gap-1">
                      <button onClick={() => setReceiving(client)} aria-label="כסף שהתקבל" title="כסף שהתקבל" className="text-primary-600 hover:text-primary-800 transition-colors p-1">
                        <HandCoins className="w-4 h-4" />
                      </button>
                      <button onClick={() => setConfirmDelete(client)} aria-label="מחיקה" className="text-slate-300 hover:text-red-400 transition-colors p-1">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showModal && <ClientModal onClose={() => setShowModal(false)} onSaved={() => { qc.invalidateQueries({ queryKey: ['clients'] }); setShowModal(false); }} />}

      {receiving && (
        <RecordReceivedModal
          client={{ id: receiving.id, fullName: receiving.fullName, balance: balanceOf(receiving) }}
          onClose={() => setReceiving(null)}
          onSaved={(clientId) => { setReceiving(null); refreshMoney(clientId); }}
        />
      )}
      {confirmDelete && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-6 max-w-sm w-full">
            <h3 className="font-bold text-slate-900 text-lg mb-2">מחיקת לקוח</h3>
            <p className="text-slate-600 text-sm mb-6">
              האם למחוק את <strong>{confirmDelete.fullName}</strong>? פעולה זו תמחק גם את כל הפגישות, המשימות והתשלומים.
            </p>
            <div className="flex gap-3">
              <button onClick={() => deleteClient.mutate(confirmDelete.id)} disabled={deleteClient.isPending}
                className="btn-primary bg-red-500 hover:bg-red-600 flex-1 justify-center">
                {deleteClient.isPending ? 'מוחק...' : 'כן, מחק'}
              </button>
              <button onClick={() => setConfirmDelete(null)} className="btn-secondary flex-1 justify-center">ביטול</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
