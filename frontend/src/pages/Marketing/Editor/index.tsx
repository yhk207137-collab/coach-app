import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import { ArrowRight, Undo2, Redo2, Eye, Monitor, Smartphone, Loader2, CheckCircle2, Save, LayoutTemplate, MailPlus, X, PencilRuler } from 'lucide-react';
import api from '../../../services/api';
import { BLOCKS, Block, Campaign, Design, DesignSettings, DomainStatus, MarketingSettings, RICH_TYPES, newId, GUIDE_MAIL_BLOCK } from '../shared';
import Canvas from './Canvas';
import Panel from './Panel';
import PreviewModal from './PreviewModal';
import SendStep, { SendMeta } from './SendStep';
import MediaPicker from '../MediaPicker';
import VideoPicker from '../VideoPicker';
import { FormatToolbar } from './RichText';

type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

export default function CampaignEditor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: campaign, isLoading, error } = useQuery<Campaign>({
    queryKey: ['campaign', id],
    queryFn: () => api.get(`/marketing/campaigns/${id}`).then((r) => r.data),
    staleTime: Infinity,
  });
  const { data: mkt } = useQuery<{ settings: MarketingSettings; domain: DomainStatus }>({
    queryKey: ['marketing-settings'],
    queryFn: () => api.get('/marketing/settings').then((r) => r.data),
  });
  // The landing page's address, to tell when an email carries the offer with a link to it.
  const { data: promoInfo } = useQuery<{ defaultUrl: string }>({
    queryKey: ['marketing-promotions'],
    queryFn: () => api.get('/marketing/promotions').then((r) => r.data),
  });

  const [design, setDesign] = useState<Design | null>(null);
  const [meta, setMeta] = useState<SendMeta | null>(null);
  const [step, setStep] = useState<'design' | 'send'>('design');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [preview, setPreview] = useState(false);
  const [pickFor, setPickFor] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  // On a phone the blocks panel opens as a sheet from the bottom instead of a side column.
  const [sheet, setSheet] = useState(false);
  const isPhone = () => window.matchMedia('(max-width: 767px)').matches;
  // Text is edited right in the email, so tapping text does not cover it with the sheet.
  const select = (bid: string | null) => {
    setSelectedId(bid);
    const b = bid ? design?.blocks.find((x) => x.id === bid) : null;
    if (b && !RICH_TYPES.includes(b.type) && isPhone()) setSheet(true);
  };
  const past = useRef<Design[]>([]);
  const future = useRef<Design[]>([]);
  const lastSnapshot = useRef<number>(0);
  const saveTimer = useRef<number>();
  const pending = useRef<{ design?: Design; meta?: Partial<SendMeta> }>({});

  const readOnly = campaign ? ['SENDING', 'SENT'].includes(campaign.status) : false;

  useEffect(() => {
    if (campaign && !design) {
      setDesign(campaign.design);
      setMeta({
        name: campaign.name, subject: campaign.subject, preheader: campaign.preheader, fromName: campaign.fromName,
        markAsAd: campaign.markAsAd, audienceTags: campaign.audienceTags,
      });
    }
  }, [campaign, design]);

  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    const body = { ...(pending.current.meta || {}), ...(pending.current.design ? { design: pending.current.design } : {}) };
    pending.current = {};
    if (Object.keys(body).length === 0 || readOnly) return;
    setSaveState('saving');
    try {
      await api.put(`/marketing/campaigns/${id}`, body);
      setSaveState('saved');
      qc.invalidateQueries({ queryKey: ['campaigns'] });
    } catch (err: any) {
      setSaveState('error');
      toast.error(err.response?.data?.error || 'השמירה נכשלה');
    }
  }, [id, qc, readOnly]);

  const scheduleSave = useCallback((patch: { design?: Design; meta?: Partial<SendMeta> }) => {
    if (patch.design) pending.current.design = patch.design;
    if (patch.meta) pending.current.meta = { ...(pending.current.meta || {}), ...patch.meta };
    setSaveState('dirty');
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flush(), 1200);
  }, [flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current.design || pending.current.meta) { void flush(); e.preventDefault(); } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [flush]);

  const commit = useCallback((next: Design, coalesce = false) => {
    setDesign((prev) => {
      if (prev && (!coalesce || Date.now() - lastSnapshot.current > 800)) {
        past.current = [...past.current.slice(-60), prev];
        future.current = [];
      }
      lastSnapshot.current = Date.now();
      return next;
    });
    scheduleSave({ design: next });
  }, [scheduleSave]);

  const updateMeta = (patch: Partial<SendMeta>) => {
    setMeta((m) => (m ? { ...m, ...patch } : m));
    scheduleSave({ meta: patch });
  };

  const undo = () => {
    if (!design || !past.current.length) return;
    const prev = past.current.pop()!;
    future.current.push(design);
    setDesign(prev);
    scheduleSave({ design: prev });
  };
  const redo = () => {
    if (!design || !future.current.length) return;
    const next = future.current.pop()!;
    past.current.push(design);
    setDesign(next);
    scheduleSave({ design: next });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) { e.preventDefault(); removeBlock(selectedId); }
      if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const blocks = design?.blocks || [];
  const selected = useMemo(() => blocks.find((b) => b.id === selectedId) || null, [blocks, selectedId]);

  const updateBlock = (bid: string, patch: Partial<Block>) => {
    if (!design || readOnly) return;
    const isText = 'html' in patch || 'text' in patch;
    commit({ ...design, blocks: design.blocks.map((b) => (b.id === bid ? { ...b, ...patch } : b)) }, isText);
  };
  const insertBlock = (type: string, index: number, extra: Partial<Block> = {}) => {
    if (!design || readOnly) return;
    const def = type === GUIDE_MAIL_BLOCK.type ? GUIDE_MAIL_BLOCK : BLOCKS.find((b) => b.type === type);
    if (!def) return;
    const block = { ...def.create(design.settings.brand), ...extra };
    const arr = [...design.blocks];
    arr.splice(Math.max(0, Math.min(index, arr.length)), 0, block);
    commit({ ...design, blocks: arr });
    setSelectedId(block.id);
    if ((type === 'image' || type === 'logo' || type === 'imageText' || type === 'video')) setPickFor(block.id);
  };
  const addAfterSelected = (type: string) => {
    const idx = selectedId ? blocks.findIndex((b) => b.id === selectedId) + 1 : blocks.length;
    insertBlock(type, idx);
  };
  const moveBlock = (bid: string, to: number) => {
    if (!design || readOnly) return;
    const from = design.blocks.findIndex((b) => b.id === bid);
    if (from < 0 || to < 0 || to > design.blocks.length) return;
    const target = to > from ? to - 1 : to;
    if (target === from) return;
    const arr = [...design.blocks];
    const [item] = arr.splice(from, 1);
    arr.splice(target, 0, item);
    commit({ ...design, blocks: arr });
  };
  const duplicateBlock = (bid: string) => {
    if (!design || readOnly) return;
    const idx = design.blocks.findIndex((b) => b.id === bid);
    const copy = { ...design.blocks[idx], id: newId() };
    const arr = [...design.blocks];
    arr.splice(idx + 1, 0, copy);
    commit({ ...design, blocks: arr });
    setSelectedId(copy.id);
  };
  function removeBlock(bid: string) {
    if (!design || readOnly) return;
    commit({ ...design, blocks: design.blocks.filter((b) => b.id !== bid) });
    setSelectedId(null);
  }
  const updateSettings = (patch: Partial<DesignSettings>) => {
    if (!design || readOnly) return;
    commit({ ...design, settings: { ...design.settings, ...patch } });
  };

  const saveAsTemplate = async () => {
    const name = prompt('שם לתבנית החדשה:', meta?.name || '');
    if (!name || !design) return;
    try {
      await api.post('/marketing/templates', { name, design });
      toast.success('התבנית נשמרה. אפשר לבחור בה כשיוצרים קמפיין חדש.');
      qc.invalidateQueries({ queryKey: ['marketing-templates'] });
    } catch {
      toast.error('שמירת התבנית נכשלה');
    }
  };

  const goBack = async () => {
    await flush();
    navigate(campaign?.kind === 'WELCOME' ? '/marketing/campaigns' : readOnly ? `/marketing/campaigns/${id}/report` : '/marketing/campaigns');
  };

  if (isLoading || (!design && !error)) {
    return <div className="h-screen flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-primary-500" /></div>;
  }
  if (error || !campaign || !design || !meta) {
    return <div className="h-screen flex items-center justify-center text-slate-500">הקמפיין לא נמצא</div>;
  }

  const missingLinks = blocks.filter((b) => b.type === 'button' && !String(b.url || '').trim()).length;
  const emptyImages = blocks.filter((b) => ['image', 'logo', 'imageText'].includes(b.type) && !b.src).length;
  const missingVideos = blocks.filter((b) => b.type === 'video' && !b.url).length;
  const attachedBytes = blocks.filter((b) => b.type === 'video' && b.attach).reduce((n, b) => n + (Number(b.fileSize) || 0), 0);
  const pickBlock = blocks.find((b) => b.id === pickFor);
  const richSelected = selected && RICH_TYPES.includes(selected.type);
  const landingHost = (() => { try { return new URL(promoInfo?.defaultUrl || '').host.replace(/^www\./, ''); } catch { return ''; } })();
  const guideUrl = mkt?.settings?.guideUrl || '';
  const isOfferLink = (u: unknown) => {
    const url = String(u || '').trim();
    if (!/^https?:\/\//i.test(url)) return false;
    if (guideUrl && url.split('?')[0] === guideUrl.split('?')[0]) return true;
    try { return !!landingHost && new URL(url).host.replace(/^www\./, '') === landingHost; } catch { return false; }
  };
  const offerIndex = blocks.map((b) => isOfferLink(b.url) || isOfferLink(b.link)).lastIndexOf(true);
  const offerWithoutMailButton = offerIndex >= 0 && !blocks.some((b) => b.type === 'guideByMail');
  // A promotion's code on the offer link (?src=) goes on the mail button too, so its requests count for that promotion.
  const offerCode = (() => {
    if (offerIndex < 0) return null;
    const b = blocks[offerIndex];
    try { return new URL(String(isOfferLink(b.url) ? b.url : b.link)).searchParams.get('src')?.toLowerCase() || null; } catch { return null; }
  })();

  return (
    <div className="h-[100dvh] flex flex-col bg-slate-100" dir="rtl">
      <header className="flex-shrink-0 bg-white border-b border-slate-200 flex flex-wrap md:flex-nowrap items-center gap-x-2 gap-y-1.5 md:gap-3 px-2 md:px-4 py-2 md:py-0 md:h-16">
        <button type="button" onClick={goBack} className="btn-ghost p-2" title="חזרה"><ArrowRight className="w-5 h-5" /></button>
        <input
          value={meta.name}
          onChange={(e) => updateMeta({ name: e.target.value })}
          className="font-semibold text-slate-900 bg-transparent rounded-lg px-2 py-1 hover:bg-slate-50 focus:bg-slate-50 outline-none min-w-0 flex-1 md:flex-none md:w-48 lg:w-72"
          title="שם הקמפיין (רק אתם רואים אותו)"
        />
        <div className="order-last md:order-none basis-full md:basis-auto flex bg-slate-100 rounded-xl p-1 gap-1 md:mx-auto">
          <button type="button" onClick={() => setStep('design')} className={clsx('flex-1 md:flex-none px-4 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap', step === 'design' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500')}>1. עיצוב</button>
          <button type="button" onClick={async () => { await flush(); setStep('send'); }} className={clsx('flex-1 md:flex-none px-4 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap', step === 'send' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500')}>
            2. {campaign.kind === 'WELCOME' ? 'הגדרות והפעלה' : 'הגדרות ושליחה'}
          </button>
        </div>
        <span className="hidden md:flex items-center gap-1 text-xs text-slate-400 w-20">
          {readOnly ? 'נשלח · לקריאה בלבד' : saveState === 'saving' ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> שומר…</> : saveState === 'dirty' ? 'לא נשמר' : saveState === 'error' ? <span className="text-red-500">שגיאה</span> : <><CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> נשמר</>}
        </span>
        {step === 'design' && (
          <>
            <button type="button" onClick={undo} disabled={!past.current.length} className="btn-ghost p-2 disabled:opacity-30" title="ביטול (Ctrl+Z)"><Undo2 className="w-4 h-4" /></button>
            <button type="button" onClick={redo} disabled={!future.current.length} className="btn-ghost p-2 disabled:opacity-30" title="חזרה (Ctrl+Y)"><Redo2 className="w-4 h-4" /></button>
            <div className="hidden sm:flex bg-slate-100 rounded-xl p-1 gap-1">
              <button type="button" onClick={() => setMobile(false)} className={clsx('p-1.5 rounded-lg', !mobile ? 'bg-white shadow-sm' : 'text-slate-500')} title="תצוגת מחשב"><Monitor className="w-4 h-4" /></button>
              <button type="button" onClick={() => setMobile(true)} className={clsx('p-1.5 rounded-lg', mobile ? 'bg-white shadow-sm' : 'text-slate-500')} title="תצוגת טלפון"><Smartphone className="w-4 h-4" /></button>
            </div>
            <button type="button" onClick={saveAsTemplate} className="btn-ghost text-sm hidden lg:inline-flex" title="שמירה כתבנית לשימוש חוזר"><LayoutTemplate className="w-4 h-4" /> שמירה כתבנית</button>
          </>
        )}
        <button type="button" onClick={async () => { await flush(); setPreview(true); }} className="btn-secondary text-sm px-2.5 md:px-4" title="תצוגה מקדימה"><Eye className="w-4 h-4" /><span className="hidden md:inline"> תצוגה מקדימה</span></button>
        {step === 'design' && (
          <button type="button" onClick={async () => { await flush(); setStep('send'); }} className="btn-primary text-sm hidden md:inline-flex">
            <Save className="w-4 h-4" /> {campaign.kind === 'WELCOME' ? 'המשך להפעלה' : 'המשך לשליחה'}
          </button>
        )}
      </header>

      {step === 'design' ? (
        <div className="flex-1 flex min-h-0">
          <aside className={clsx(
            'bg-white overflow-y-auto',
            // Desktop: a column on the side. Phone: a sheet from the bottom, opened with the button or by tapping a block.
            'md:static md:block md:w-80 md:flex-shrink-0 md:border-l md:border-slate-200 md:max-h-none md:rounded-none md:shadow-none',
            sheet ? 'fixed inset-x-0 bottom-0 z-50 max-h-[65dvh] rounded-t-2xl shadow-2xl border-t border-slate-200' : 'hidden',
          )}>
            <div className="md:hidden sticky top-0 z-10 bg-white flex items-center justify-between px-4 py-2 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-700">{selected ? 'עריכת הבלוק' : 'הוספת בלוקים ועיצוב'}</span>
              <button type="button" onClick={() => setSheet(false)} className="btn-ghost p-1.5" title="סגירה"><X className="w-5 h-5" /></button>
            </div>
            {readOnly ? (
              <div className="p-5 text-sm text-slate-500">הקמפיין כבר נשלח, ולכן אי אפשר לשנות אותו. אפשר לשכפל אותו מרשימת הקמפיינים ולערוך את העותק.</div>
            ) : (
              <Panel
                design={design}
                selected={selected}
                onAdd={(t) => { addAfterSelected(t); }}
                onUpdate={updateBlock}
                onSettings={updateSettings}
                onDeselect={() => setSelectedId(null)}
                onRemove={(bid) => { removeBlock(bid); setSheet(false); }}
                onPickImage={setPickFor}
              />
            )}
          </aside>
          <main className="flex-1 min-w-0 overflow-y-auto relative pb-24 md:pb-0">
            {richSelected && !readOnly && (
              // Zero-height sticky row: the toolbar floats over the canvas instead of pushing the email down.
              <div className="sticky top-3 z-40 h-0 flex justify-center pointer-events-none">
                <div className="pointer-events-auto h-fit"><FormatToolbar /></div>
              </div>
            )}
            {offerWithoutMailButton && !readOnly && (
              <div className="max-w-[640px] mx-auto mt-4 mx-4 sm:mx-auto flex items-start gap-3 rounded-2xl border border-primary-200 bg-primary-50 p-4 text-sm text-primary-900">
                <MailPlus className="w-5 h-5 text-primary-600 flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="font-semibold">במייל הזה יש הצעה לקבל את המדריך, עם קישור.</p>
                  <p className="text-primary-800 mt-0.5">למי שיש לו רק מייל, בלי דפדפן: כפתור שפותח מייל מוכן, והמדריך נשלח אליו אוטומטית בתשובה.</p>
                </div>
                <button type="button" onClick={() => insertBlock(GUIDE_MAIL_BLOCK.type, offerIndex + 1, offerCode ? { code: offerCode } : {})} className="btn-primary text-sm flex-shrink-0">הוספת הכפתור</button>
              </div>
            )}
            <div className={clsx(readOnly && 'pointer-events-none')}>
              <Canvas
                design={design}
                settings={mkt?.settings}
                selectedId={selectedId}
                mobile={mobile}
                onSelect={select}
                onUpdate={updateBlock}
                onMove={moveBlock}
                onInsert={insertBlock}
                onDuplicate={duplicateBlock}
                onRemove={removeBlock}
                onPickImage={setPickFor}
              />
            </div>
            {!sheet && !readOnly && (
              <div className="md:hidden fixed bottom-0 inset-x-0 z-30 flex gap-2 p-3 bg-white/95 border-t border-slate-200">
                <button type="button" onClick={() => { setSelectedId(null); setSheet(true); }} className="btn-secondary flex-1 justify-center text-sm"><PencilRuler className="w-4 h-4" /> הוספה ועיצוב</button>
                <button type="button" onClick={async () => { await flush(); setStep('send'); }} className="btn-primary flex-1 justify-center text-sm"><Save className="w-4 h-4" /> {campaign.kind === 'WELCOME' ? 'המשך להפעלה' : 'המשך לשליחה'}</button>
              </div>
            )}
          </main>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          {readOnly ? (
            <div className="max-w-xl mx-auto p-10 text-center text-slate-500">הקמפיין כבר נשלח. <button className="text-primary-600 underline" onClick={() => navigate(`/marketing/campaigns/${id}/report`)}>לדוח הקמפיין</button></div>
          ) : (
            <SendStep
              campaign={campaign}
              meta={meta}
              onMeta={updateMeta}
              flush={flush}
              settings={mkt?.settings}
              domain={mkt?.domain}
              missingLinks={missingLinks}
              emptyImages={emptyImages}
              missingVideos={missingVideos}
              attachedBytes={attachedBytes}
            />
          )}
        </div>
      )}

      {preview && (
        <PreviewModal campaignId={campaign.id} design={design} subject={meta.subject} preheader={meta.preheader} markAsAd={meta.markAsAd} onClose={() => setPreview(false)} />
      )}
      {pickFor && pickBlock?.type === 'video' && (
        <VideoPicker block={pickBlock} onClose={() => setPickFor(null)} onSelect={(patch) => updateBlock(pickFor, patch)} />
      )}
      {pickFor && pickBlock?.type !== 'video' && (
        <MediaPicker
          onClose={() => setPickFor(null)}
          onSelect={(item) => updateBlock(pickFor, { src: item.url })}
        />
      )}
    </div>
  );
}
