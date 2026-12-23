// Client documents open only for whoever is logged in: the app asks the server for a link that
// works for a few minutes, then opens it. The tab is opened first, at the tap itself, so phones
// don't block it as a pop-up.
import toast from 'react-hot-toast';
import api from '../services/api';

export async function openDocument(id: string) {
  const tab = window.open('', '_blank');
  try {
    const { data } = await api.get(`/documents/${id}/open`);
    if (tab) tab.location.href = data.url;
    else window.location.href = data.url;
  } catch {
    tab?.close();
    toast.error('לא הצלחתי לפתוח את המסמך. נסה שוב.');
  }
}
