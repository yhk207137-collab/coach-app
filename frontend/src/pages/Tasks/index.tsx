// All tasks in one list: about clients and the owner's own (also added from WhatsApp).
// Open tasks are grouped by when they are due; a tap on the circle marks one done.
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CheckSquare, Circle, CheckCircle2, Pencil, Trash2, Plus, Clock } from 'lucide-react';
import api from '../../services/api';
import { Task, TaskStatus } from '../../types';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import TaskModal from './TaskModal';
import { useLinkFlag } from '../../hooks/useLinkFlag';

type View = 'open' | 'done' | 'all';
const VIEWS: { key: View; label: string }[] = [
  { key: 'open', label: 'פתוחות' },
  { key: 'done', label: 'הושלמו' },
  { key: 'all', label: 'הכול' },
];

const TZ = 'Asia/Jerusalem';
const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const daysFromToday = (iso: string) => Math.round((Date.parse(dayKey(new Date(iso))) - Date.parse(dayKey(new Date()))) / 86_400_000);

function dueLabel(iso?: string) {
  if (!iso) return null;
  const n = daysFromToday(iso);
  if (n < 0) return { text: n === -1 ? 'באיחור של יום' : `באיחור של ${-n} ימים`, cls: 'text-red-600 font-semibold' };
  if (n === 0) return { text: 'היום', cls: 'text-amber-700 font-semibold' };
  if (n === 1) return { text: 'מחר', cls: 'text-slate-700' };
  const d = new Date(iso);
  return { text: n < 7 ? new Intl.DateTimeFormat('he-IL', { timeZone: TZ, weekday: 'long' }).format(d) : new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: 'numeric', month: 'numeric' }).format(d), cls: 'text-slate-500' };
}

const GROUPS = [
  { key: 'late', label: 'באיחור', test: (t: Task) => !!t.dueDate && daysFromToday(t.dueDate) < 0 },
  { key: 'today', label: 'היום', test: (t: Task) => !!t.dueDate && daysFromToday(t.dueDate) === 0 },
  { key: 'week', label: 'בשבוע הקרוב', test: (t: Task) => !!t.dueDate && daysFromToday(t.dueDate) > 0 && daysFromToday(t.dueDate) <= 7 },
  { key: 'later', label: 'בהמשך', test: (t: Task) => !!t.dueDate && daysFromToday(t.dueDate) > 7 },
  { key: 'none', label: 'בלי תאריך', test: (t: Task) => !t.dueDate },
];

export default function TasksPage() {
  const qc = useQueryClient();
  const [view, setView] = useState<View>('open');
  const [editTask, setEditTask] = useState<Task | null>(null);
  const [adding, setAdding] = useLinkFlag('new');

  const { data: tasks = [], isLoading } = useQuery<Task[]>({
    queryKey: ['tasks', view],
    queryFn: () => api.get(`/tasks${view === 'open' ? '?status=OPEN' : view === 'done' ? '?status=COMPLETED' : ''}`).then((r) => r.data),
  });
  const { data: openCount } = useQuery<Task[]>({ queryKey: ['tasks', 'open'], queryFn: () => api.get('/tasks?status=OPEN').then((r) => r.data), enabled: view !== 'open' });
  const open = view === 'open' ? tasks : openCount || [];

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TaskStatus }) => api.put(`/tasks/${id}`, { status }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      if (v.status === 'COMPLETED') toast.success('כל הכבוד, בוצע ✓');
    },
    onError: () => toast.error('שגיאה בעדכון'),
  });
  const deleteTask = useMutation({
    mutationFn: (id: string) => api.delete(`/tasks/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['tasks'] }); toast.success('המשימה נמחקה'); },
    onError: () => toast.error('שגיאה במחיקה'),
  });

  const late = open.filter((t) => t.dueDate && daysFromToday(t.dueDate) < 0).length;
  const today = open.filter((t) => t.dueDate && daysFromToday(t.dueDate) === 0).length;

  const row = (task: Task) => {
    const done = task.status === 'COMPLETED';
    const due = done ? null : dueLabel(task.dueDate);
    return (
      <div key={task.id} className="flex items-start gap-3 px-4 py-3" data-task={task.id}>
        <button
          type="button"
          aria-label={done ? 'להחזיר לפתוחה' : 'סימון כבוצע'}
          onClick={() => setStatus.mutate({ id: task.id, status: done ? 'PENDING' : 'COMPLETED' })}
          className="mt-0.5 shrink-0 text-slate-300 hover:text-emerald-500"
          data-task-toggle
        >
          {done ? <CheckCircle2 className="h-6 w-6 text-emerald-500" /> : <Circle className="h-6 w-6" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className={clsx('text-[15px] font-medium leading-snug', done ? 'text-slate-400 line-through' : 'text-slate-800')}>{task.title}</p>
          {task.description && <p className="mt-0.5 text-xs text-slate-500">{task.description}</p>}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            {task.client ? (
              <Link to={`/clients/${task.clientId}`} className="font-medium text-primary-700 hover:underline">{task.client.fullName}</Link>
            ) : (
              <span className="text-slate-400">משימה שלי</span>
            )}
            {due && <span className={due.cls}>· {due.text}</span>}
            {task.status === 'IN_PROGRESS' && <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 font-semibold text-blue-700"><Clock className="h-3 w-3" />בתהליך</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          <button type="button" onClick={() => setEditTask(task)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-50 hover:text-primary-600" aria-label="עריכה"><Pencil className="h-4 w-4" /></button>
          <button type="button" onClick={() => confirm(`למחוק את המשימה "${task.title}"?`) && deleteTask.mutate(task.id)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-50 hover:text-red-500" aria-label="מחיקה"><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="page-header">
        <div>
          <h1 className="page-title">משימות</h1>
          <p className="page-subtitle">
            {open.length} פתוחות{late ? <> · <span className="font-semibold text-red-600">{late} באיחור</span></> : null}{today ? ` · ${today} להיום` : ''}
          </p>
        </div>
        <button type="button" onClick={() => setAdding(true)} className="btn-primary" data-new-task><Plus className="h-4 w-4" />משימה חדשה</button>
      </div>

      <div className="mb-4 flex gap-2 overflow-x-auto no-scrollbar">
        {VIEWS.map((v) => (
          <button key={v.key} type="button" onClick={() => setView(v.key)} className={clsx('chip', view === v.key && 'chip-on')}>
            {v.label}{v.key === 'open' && <span className="chip-count">{open.length}</span>}
          </button>
        ))}
      </div>

      <p className="mb-3 text-xs text-slate-500">אפשר גם לכתוב לעוזר בוואטסאפ: "משימה: להתקשר לרואה החשבון עד יום חמישי", "מה המשימות שלי?", "סיימתי את ...".</p>

      {isLoading ? (
        <div className="flex justify-center py-12"><div className="h-6 w-6 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" /></div>
      ) : tasks.length === 0 ? (
        <div className="card py-14 text-center text-slate-400">
          <CheckSquare className="mx-auto mb-3 h-10 w-10 opacity-30" />
          <p>{view === 'open' ? 'אין משימות פתוחות 🎉' : 'אין משימות'}</p>
        </div>
      ) : view === 'open' ? (
        <div className="space-y-4">
          {GROUPS.map((g) => {
            const list = tasks.filter(g.test);
            if (!list.length) return null;
            return (
              <section key={g.key} data-task-group={g.key}>
                <h2 className={clsx('mb-1.5 text-sm font-bold', g.key === 'late' ? 'text-red-600' : 'text-slate-500')}>{g.label} <span className="font-normal">({list.length})</span></h2>
                <div className="card divide-y divide-slate-100 p-0">{list.map(row)}</div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="card divide-y divide-slate-100 p-0">{tasks.map(row)}</div>
      )}

      {(editTask || adding) && (
        <TaskModal
          task={editTask || undefined}
          onClose={() => { setEditTask(null); setAdding(false); }}
          onSaved={() => { qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); setEditTask(null); setAdding(false); }}
        />
      )}
    </div>
  );
}
