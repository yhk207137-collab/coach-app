import { useEffect, useRef, useState } from 'react';
import { X, Upload, Loader2, Link2, ImagePlus } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { Block, mb } from './shared';
import { uploadImage } from './MediaPicker';

const MAX_VIDEO = 150 * 1024 * 1024;
const MAX_SIDE = 1200;

type Cover = { source: CanvasImageSource; width: number; height: number } | null;

// Email programs show a picture, not a player, so the play button is drawn into the cover itself.
async function uploadCover(cover: Cover): Promise<{ src: string; portrait: boolean }> {
  const w0 = cover?.width || 1200;
  const h0 = cover?.height || 675;
  const scale = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const w = Math.round(w0 * scale);
  const h = Math.round(h0 * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0a1e3c';
  ctx.fillRect(0, 0, w, h);
  if (cover) ctx.drawImage(cover.source, 0, 0, w, h);
  const r = Math.min(w, h) * 0.14;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fill();
  ctx.lineWidth = r * 0.08;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w / 2 - r * 0.32, h / 2 - r * 0.48);
  ctx.lineTo(w / 2 + r * 0.52, h / 2);
  ctx.lineTo(w / 2 - r * 0.32, h / 2 + r * 0.48);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('יצירת התמונה נכשלה'))), 'image/jpeg', 0.85));
  const item = await uploadImage(new File([blob], 'video-cover.jpg', { type: 'image/jpeg' }));
  return { src: item.url, portrait: h > w };
}

// A frame from about a second into the video. Null when this browser cannot read the file: a plain cover is used.
async function frameOf(file: File): Promise<Cover> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  const wait = (event: string) => new Promise<void>((res, rej) => {
    const t = window.setTimeout(() => rej(new Error('timeout')), 10_000);
    v.addEventListener(event, () => { window.clearTimeout(t); res(); }, { once: true });
    v.addEventListener('error', () => { window.clearTimeout(t); rej(new Error('unreadable')); }, { once: true });
  });
  try {
    const ready = wait('loadedmetadata');
    v.src = url;
    v.load();
    await ready;
    const seeked = wait('seeked');
    v.currentTime = Number.isFinite(v.duration) ? Math.min(1, v.duration / 3) : 0.1;
    await seeked;
    if (!v.videoWidth) return null;
    const bitmap = await createImageBitmap(v);
    return { source: bitmap, width: bitmap.width, height: bitmap.height };
  } catch {
    return null;
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}

const imageCover = async (blob: Blob): Promise<Cover> => {
  const bitmap = await createImageBitmap(blob);
  return { source: bitmap, width: bitmap.width, height: bitmap.height };
};

const youtubeId = (url: string) =>
  url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})(?![\w-])/)?.[1] || null;

interface Props {
  block: Block;
  onClose: () => void;
  onSelect: (patch: Partial<Block>) => void;
}

export default function VideoPicker({ block, onClose, onSelect }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState(block.url && !block.fileSize ? block.url : '');
  const [busy, setBusy] = useState<string | null>(null);
  // The upload takes a while; always write through the newest callback, so the email is not rolled back.
  const select = useRef(onSelect);
  useEffect(() => { select.current = onSelect; });

  const run = async (label: string, work: () => Promise<Partial<Block>>) => {
    setBusy(label);
    try {
      select.current(await work());
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || 'ההעלאה נכשלה');
      setBusy(null);
    }
  };

  const pickFile = (file?: File) => {
    if (!file) return;
    if (!/^video\/(mp4|quicktime|x-m4v)$/.test(file.type)) return void toast.error('אפשר להעלות רק סרטון MP4 או MOV');
    if (file.size > MAX_VIDEO) return void toast.error(`הסרטון שוקל ${mb(file.size)}. אפשר עד 150MB`);
    void run('מכין את הסרטון…', async () => {
      const cover = await uploadCover(await frameOf(file));
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post('/marketing/video', form, {
        onUploadProgress: (e) => {
          const done = e.total ? Math.round((e.loaded / e.total) * 100) : 0;
          setBusy(done >= 100 ? 'שומר את הסרטון…' : `מעלה את הסרטון… ${done}%`);
        },
      });
      return { url: data.url, fileSize: data.size, fileName: file.name, attach: false, src: cover.src, width: cover.portrait ? 55 : 100 };
    });
  };

  const useLink = () => {
    const url = /^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`;
    let ok = false;
    try { ok = new URL(url).hostname.includes('.'); } catch { /* not a link */ }
    if (!ok) return void toast.error('הקישור לא תקין');
    void run('מוסיף את הסרטון…', async () => {
      const id = youtubeId(url);
      const picture = id
        ? await api.get(`/marketing/video-cover/${id}`, { responseType: 'blob' }).then((r) => imageCover(r.data)).catch(() => null)
        : null;
      const cover = await uploadCover(picture);
      return { url, fileSize: 0, fileName: '', attach: false, src: cover.src, width: 100 };
    });
  };

  const pickCover = (file?: File) => {
    if (!file) return;
    void run('מחליף את התמונה…', async () => ({ src: (await uploadCover(await imageCover(file))).src }));
  };

  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col animate-fade-in">
        <div className="modal-header">
          <h2 className="font-semibold text-slate-900">בחירת סרטון</h2>
          <button type="button" onClick={onClose} disabled={!!busy} title="סגירה" className="btn-ghost p-1.5 rounded-lg disabled:opacity-30"><X className="w-4 h-4" /></button>
        </div>
        {busy ? (
          <div className="p-12 text-center" role="status">
            <Loader2 className="w-8 h-8 animate-spin text-primary-500 mx-auto mb-3" />
            <p className="font-medium text-slate-700">{busy}</p>
            <p className="text-xs text-slate-500 mt-1">לא לסגור את המסך עד לסיום</p>
          </div>
        ) : (
          <div className="p-6 overflow-y-auto space-y-6">
            <button type="button" onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pickFile(e.dataTransfer.files[0]); }}
              className="w-full border-2 border-dashed border-slate-200 hover:border-primary-300 hover:bg-slate-50 rounded-2xl p-8 text-center transition-colors">
              <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <span className="block font-medium text-slate-700">העלאת סרטון מהטלפון או מהמחשב</span>
              <span className="block text-xs text-slate-500 mt-1">MP4 או MOV, עד 150MB</span>
            </button>
            <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/x-m4v" hidden onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />

            <div>
              <label className="label" htmlFor="video-link">או קישור לסרטון (יוטיוב, דרייב וכו')</label>
              <div className="flex gap-2">
                <input id="video-link" className="input flex-1 min-w-0" dir="ltr" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && link.trim() && useLink()} placeholder="https://..." />
                <button type="button" onClick={useLink} disabled={!link.trim()} className="btn-primary text-sm disabled:opacity-40"><Link2 className="w-4 h-4" /> הוספה</button>
              </div>
            </div>

            {block.url && (
              <div>
                <button type="button" onClick={() => coverRef.current?.click()} className="btn-secondary w-full justify-center text-sm"><ImagePlus className="w-4 h-4" /> החלפת תמונת השער בלבד</button>
                <input ref={coverRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { pickCover(e.target.files?.[0]); e.target.value = ''; }} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
