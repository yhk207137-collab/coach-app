import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { UPLOAD_DIR } from '../lib/uploads';
import { ensureLocal } from '../lib/fileStore';
import { sendEmail, sendingDomainStatus, getResendDeliveryStatus, EmailError, EmailAttachment } from '../lib/email';
import { renderEmail, renderSubject, videoIsAttached, VIDEO_ATTACH_MAX, FooterInfo, BRAND_COLOR } from './emailRender';
import { welcomeDesign } from './emailStarters';

// ── Settings ────────────────────────────────────────────────────────────────

export interface MarketingSettings {
  senderName: string;
  replyTo: string;
  businessName: string;
  address: string;
  details: string;
  reason: string;
  brand: string;
  logoUrl: string;
  // The guide file people download from the emails; clicks on it count as downloads.
  guideUrl: string;
  guideName: string;
}

const SETTINGS_KEY = 'marketing_settings';
// The purple default before the switch to the logo colors.
const OLD_BRAND_COLOR = '#6d28d9';

export async function getMarketingSettings(): Promise<MarketingSettings> {
  const [row, coach] = await Promise.all([
    prisma.setting.findUnique({ where: { key: SETTINGS_KEY } }),
    prisma.user.findFirst({ where: { role: 'COACH' }, select: { email: true } }),
  ]);
  const saved = row ? (JSON.parse(row.value) as Partial<MarketingSettings>) : {};
  return {
    senderName: saved.senderName ?? 'יהושע כהן',
    replyTo: saved.replyTo ?? coach?.email ?? '',
    businessName: saved.businessName ?? 'יהושע כהן — אסטרטגיה וליווי לעמותות',
    address: saved.address ?? '',
    details: saved.details ?? 'לפרטים: 050-4167903',
    reason: saved.reason ?? 'קיבלת את המייל הזה כי נרשמת לדיוור "המדריך לעמותה מנצחת".',
    brand: saved.brand && saved.brand !== OLD_BRAND_COLOR ? saved.brand : BRAND_COLOR,
    logoUrl: saved.logoUrl ?? '',
    guideUrl: saved.guideUrl ?? '',
    guideName: saved.guideName ?? '',
  };
}

export async function saveMarketingSettings(patch: Partial<MarketingSettings>) {
  const current = await getMarketingSettings();
  const clean = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
  const next: MarketingSettings = {
    senderName: patch.senderName !== undefined ? clean(patch.senderName, 60) : current.senderName,
    replyTo: patch.replyTo !== undefined ? clean(patch.replyTo, 120).toLowerCase() : current.replyTo,
    businessName: patch.businessName !== undefined ? clean(patch.businessName, 120) : current.businessName,
    address: patch.address !== undefined ? clean(patch.address, 160) : current.address,
    details: patch.details !== undefined ? clean(patch.details, 200) : current.details,
    reason: patch.reason !== undefined ? clean(patch.reason, 200) : current.reason,
    brand: patch.brand !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(patch.brand)) ? String(patch.brand) : current.brand,
    logoUrl: patch.logoUrl !== undefined ? clean(patch.logoUrl, 500) : current.logoUrl,
    guideUrl: patch.guideUrl !== undefined && (!patch.guideUrl || /^https?:\/\//i.test(String(patch.guideUrl))) ? clean(patch.guideUrl, 500) : current.guideUrl,
    guideName: patch.guideName !== undefined ? clean(patch.guideName, 120) : current.guideName,
  };
  await prisma.setting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

const footerFrom = (s: MarketingSettings): FooterInfo => ({ businessName: s.businessName, address: s.address, details: s.details, reason: s.reason });

// ── Public URL used inside emails (links, pixel, images, unsubscribe) ───────

// Kosher filters block domains they don't know yet, app.yehoshua.co.il among them, and a recipient
// who can't reach the unsubscribe page is a legal problem. Everything inside emails uses the address
// the filters let through; once they open the domain, set EMAIL_BASE_URL to it.
const FILTER_SAFE_URL = 'https://coach-app-production-908f.up.railway.app';

export async function getBaseUrl() {
  return (process.env.EMAIL_BASE_URL || FILTER_SAFE_URL).replace(/\/$/, '');
}

// Images and buttons saved in a design while the app ran on another address.
function onEmailAddress<T>(design: T, base: string): T {
  const old = process.env.PUBLIC_URL?.replace(/\/$/, '');
  return old && old !== base ? JSON.parse(JSON.stringify(design).split(old).join(base)) : design;
}

// ── Tracking links ──────────────────────────────────────────────────────────

const sign = (value: string) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET || 'dev').update(value).digest('hex').slice(0, 20);

export const verifyClick = (sendId: string, url: string, sig: string) => {
  const expected = sign(`${sendId}|${url}`);
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
};

// The guide we host is matched by path, so it still counts after the app moves to another domain.
const linkKey = (u: string) => {
  try {
    const x = new URL(u);
    return x.pathname.startsWith('/uploads/guide/') ? x.pathname : `${x.host}${x.pathname}`.replace(/\/$/, '');
  } catch {
    return '';
  }
};
export const isGuideUrl = (url: string, guideUrl: string) => !!guideUrl && !!linkKey(url) && linkKey(url) === linkKey(guideUrl);

// ── The guide in the welcome email ──────────────────────────────────────────

export const GUIDE_BUTTON_ID = 'guide-download-button';

// The guide button always points at the uploaded guide: uploading (or replacing) the file is
// enough. An empty link, or one to an older uploaded guide, would otherwise hide the button.
function withGuideLink<T>(design: T, guideUrl: string): T {
  if (!guideUrl) return design;
  const walk = (o: any): any => {
    if (Array.isArray(o)) return o.map(walk);
    if (!o || typeof o !== 'object') return o;
    if (o.id === GUIDE_BUTTON_ID && (!String(o.url || '').trim() || linkKey(String(o.url)).startsWith('/uploads/guide/'))) {
      return { ...o, url: guideUrl };
    }
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, walk(v)]));
  };
  return walk(design);
}

// The uploaded guide as a real PDF attachment of the welcome email.
const GUIDE_FILENAME = 'המדריך לעמותה מנצחת.pdf';
export async function guideAttachment(settings: MarketingSettings): Promise<EmailAttachment[]> {
  const key = linkKey(settings.guideUrl);
  if (!key.startsWith('/uploads/guide/')) return [];
  try {
    await ensureLocal(`guide/${path.basename(key)}`);
    const content = await fs.promises.readFile(path.join(UPLOAD_DIR, 'guide', path.basename(key)));
    return [{ filename: GUIDE_FILENAME, content }];
  } catch (e: any) {
    console.error('[MARKETING] guide file missing, sending without the attachment:', e?.message || e);
    return [];
  }
}

// Videos the owner chose to attach to the email itself, besides the link to them. Only files uploaded here.
async function videoAttachments(design: any, room: number): Promise<EmailAttachment[]> {
  const files: EmailAttachment[] = [];
  const done = new Set<string>();
  for (const b of Array.isArray(design?.blocks) ? design.blocks : []) {
    if (!videoIsAttached(b)) continue;
    const key = linkKeyPath(String(b.url || ''));
    if (!key.startsWith('/uploads/video/') || done.has(key)) continue;
    done.add(key);
    const file = path.basename(key);
    try {
      await ensureLocal(`video/${file}`);
      const content = await fs.promises.readFile(path.join(UPLOAD_DIR, 'video', file));
      if (content.length > room) {
        console.error('[MARKETING] video too big to attach, sending with the link only:', file);
        continue;
      }
      room -= content.length;
      const name = String(b.fileName || '').replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim().slice(0, 80) || 'סרטון';
      files.push({ filename: `${name}.mp4`, content });
    } catch (e: any) {
      console.error('[MARKETING] video file missing, sending with the link only:', e?.message || e);
    }
  }
  return files;
}
const linkKeyPath = (u: string) => { try { return new URL(u).pathname; } catch { return ''; } };

// Tells whether a clicked link is one of the campaign's videos; null when the campaign has none. A video uploaded
// here is matched by its path, since the system's address may change; any other link (YouTube...) must be the same.
export function videoLinkTest(design: any): ((url: string | null) => boolean) | null {
  const key = (u: unknown) => {
    const url = String(u || '').trim();
    const p = linkKeyPath(url);
    return p.startsWith('/uploads/video/') ? p : url.slice(0, 1000);
  };
  const videos = new Set<string>((Array.isArray(design?.blocks) ? design.blocks : []).filter((b: any) => b?.type === 'video' && b.url).map((b: any) => key(b.url)));
  return videos.size ? (url) => videos.has(key(url)) : null;
}

// Everything attached to a campaign's email: the guide (welcome email only) and its attached videos.
export async function campaignAttachments(campaign: { kind: string; design: Prisma.JsonValue }, settings: MarketingSettings): Promise<EmailAttachment[]> {
  const guide = campaign.kind === 'WELCOME' ? await guideAttachment(settings) : [];
  const used = guide.reduce((n, f) => n + f.content.length, 0);
  return [...guide, ...(await videoAttachments(campaign.design, VIDEO_ATTACH_MAX - used))];
}

export function buildForSend(
  campaign: { design: Prisma.JsonValue; subject: string; preheader: string | null; markAsAd: boolean },
  contact: { name: string | null; firstName?: string | null; email: string; unsubToken: string },
  sendId: string | null,
  base: string,
  settings: MarketingSettings
) {
  const merge = { name: contact.name, firstName: contact.firstName, email: contact.email };
  const unsubscribeUrl = sendId
    ? `${base}/unsubscribe/${contact.unsubToken}?s=${sendId}`
    : `${base}/unsubscribe/preview`;
  const design = onEmailAddress(withGuideLink(campaign.design, settings.guideUrl), base);
  const ctx = { merge, footer: footerFrom(settings), unsubscribeUrl, preheader: campaign.preheader, title: campaign.subject, guideMailTo: settings.replyTo || undefined, openPixelUrl: sendId ? `${base}/api/t/o/${sendId}.gif` : undefined };
  // A link that appears more than once is marked by its place (top / mid / bottom), so the
  // report shows who clicked the top button and who reached the bottom one.
  const counts = new Map<string, number>();
  if (sendId) renderEmail(design, { ...ctx, trackLink: (url) => { counts.set(url, (counts.get(url) || 0) + 1); return url; } });
  const seen = new Map<string, number>();
  const { html, text } = renderEmail(design, {
    ...ctx,
    trackLink: sendId ? (url) => {
      const n = counts.get(url) || 1;
      const i = seen.get(url) || 0;
      seen.set(url, i + 1);
      const pos = n < 2 ? '' : i === 0 ? 'top' : i === n - 1 ? 'bottom' : 'mid';
      return `${base}/api/t/c/${sendId}?u=${encodeURIComponent(url)}&s=${sign(`${sendId}|${url}`)}${pos ? `&p=${pos}` : ''}`;
    } : undefined,
  });
  return {
    subject: renderSubject(campaign.subject, campaign.markAsAd, merge),
    html,
    text,
    oneClickUrl: `${base}/api/public/unsubscribe/${contact.unsubToken}${sendId ? `?s=${sendId}` : ''}`,
    unsubscribeUrl,
  };
}

// ── Audience ────────────────────────────────────────────────────────────────

export function audienceWhere(tags: string[]): Prisma.ContactWhereInput {
  return { status: 'SUBSCRIBED', ...(tags.length ? { tags: { hasSome: tags } } : {}) };
}

// Other campaigns with the same subject that went out (or are about to) in the last 30 days, and who in
// this campaign's audience already got one of them: so the same email does not reach anyone twice.
const sameSubject = (s: string) => s.trim().replace(/\s+/g, ' ');
export async function sameSubjectCampaigns(campaignId: string) {
  const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  const subject = sameSubject(campaign.subject);
  if (!subject) return { matches: [], alreadyGot: new Set<string>() };
  const since = new Date(Date.now() - 30 * 24 * 3600_000);
  const others = (await prisma.campaign.findMany({
    where: { id: { not: campaignId }, kind: 'BROADCAST', status: { in: ['SCHEDULED', 'SENDING', 'SENT'] }, OR: [{ sentAt: { gte: since } }, { startedAt: { gte: since } }, { scheduledAt: { gte: since } }] },
    select: { id: true, name: true, subject: true, status: true, sentAt: true, startedAt: true, scheduledAt: true },
  })).filter((c) => sameSubject(c.subject) === subject);
  const audience = await prisma.contact.findMany({ where: audienceWhere(campaign.audienceTags), select: { id: true } });
  const sends = others.length
    ? await prisma.campaignSend.findMany({ where: { campaignId: { in: others.map((o) => o.id) }, contactId: { in: audience.map((a) => a.id) }, status: { notIn: ['FAILED', 'SKIPPED'] } }, select: { contactId: true, campaignId: true } })
    : [];
  const alreadyGot = new Set(sends.map((x) => x.contactId));
  const matches = others.map((o) => ({ id: o.id, name: o.name, status: o.status, when: o.sentAt || o.startedAt || o.scheduledAt, overlap: new Set(sends.filter((x) => x.campaignId === o.id).map((x) => x.contactId)).size }));
  return { matches, alreadyGot };
}

export async function startCampaign(campaignId: string, scheduledAt: Date | null, skipAlreadyGot = false) {
  const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  let contacts = await prisma.contact.findMany({ where: audienceWhere(campaign.audienceTags), select: { id: true, email: true } });
  if (skipAlreadyGot) {
    const { alreadyGot } = await sameSubjectCampaigns(campaignId);
    contacts = contacts.filter((c) => !alreadyGot.has(c.id));
  }
  if (contacts.length === 0) throw new Error(skipAlreadyGot ? 'כל הנמענים כבר קיבלו מייל עם אותו נושא' : 'אין נמענים רשומים בקהל שנבחר');
  await prisma.$transaction([
    prisma.campaignSend.createMany({
      data: contacts.map((c) => ({ campaignId, contactId: c.id, email: c.email })),
      skipDuplicates: true,
    }),
    prisma.campaign.update({
      where: { id: campaignId },
      data: scheduledAt
        ? { status: 'SCHEDULED', scheduledAt, baseUrl: await getBaseUrl() }
        : { status: 'SENDING', startedAt: new Date(), scheduledAt: null, baseUrl: await getBaseUrl() },
    }),
  ]);
  setTimeout(() => void processQueue(), 500);
  return contacts.length;
}

// ── Sending queue ───────────────────────────────────────────────────────────

// Resend's own plan limit is the real cap: past it Resend answers 429 and the send waits in the queue.
export const DAILY_LIMIT = parseInt(process.env.EMAIL_DAILY_LIMIT || '2000');

export async function sentInLast24h() {
  return prisma.campaignSend.count({ where: { sentAt: { gte: new Date(Date.now() - 24 * 3600_000) } } });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let queueRunning = false;

export async function processQueue() {
  if (queueRunning) return;
  queueRunning = true;
  try {
    await prisma.campaign.updateMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() } },
      data: { status: 'SENDING', startedAt: new Date() },
    });
    // Nothing is in flight while the lock is held, so a SENDING row was left by a restart; the
    // idempotency key on retry prevents a duplicate email.
    await prisma.campaignSend.updateMany({ where: { status: 'SENDING' }, data: { status: 'QUEUED' } });

    const domain = await sendingDomainStatus();
    if (!domain.ready) return;

    let remaining = DAILY_LIMIT - (await sentInLast24h());
    if (remaining <= 0) return;

    const settings = await getMarketingSettings();
    if (!settings.address.trim()) {
      console.error('[MARKETING] no business address in the settings; nothing is sent until there is one');
      return;
    }
    const base = await getBaseUrl();
    const sends = await prisma.campaignSend.findMany({
      where: { status: 'QUEUED', campaign: { status: { in: ['SENDING', 'ACTIVE'] } } },
      include: { contact: true, campaign: true },
      orderBy: { createdAt: 'asc' },
      take: Math.min(remaining, 40),
    });

    // Read once per campaign, not once per recipient.
    const filesOf = new Map<string, EmailAttachment[]>();
    for (const send of sends) {
      if (send.contact.status !== 'SUBSCRIBED') {
        await prisma.campaignSend.update({ where: { id: send.id }, data: { status: 'SKIPPED', error: 'הנמען אינו רשום' } });
        continue;
      }
      await prisma.campaignSend.update({ where: { id: send.id }, data: { status: 'SENDING' } });
      const built = buildForSend(send.campaign, send.contact, send.id, send.campaign.baseUrl || base, settings);
      try {
        // The welcome email carries the guide itself, besides the download button.
        let attachments = filesOf.get(send.campaignId);
        if (!attachments) filesOf.set(send.campaignId, (attachments = await campaignAttachments(send.campaign, settings)));
        const resendId = await sendEmail(send.email, built.subject, built.html, attachments, {
          logAs: send.campaign.kind === 'WELCOME' ? 'המדריך (מייל ברוכים הבאים)' : 'דיוור',
          logGroup: `campaign:${send.campaign.id}`,
          fromName: send.campaign.fromName || settings.senderName,
          replyTo: settings.replyTo || undefined,
          text: built.text,
          idempotencyKey: `send-${send.id}`,
          headers: {
            'List-Unsubscribe': `<${built.oneClickUrl}>${settings.replyTo ? `, <mailto:${settings.replyTo}?subject=unsubscribe>` : ''}`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        });
        await prisma.campaignSend.update({ where: { id: send.id }, data: { status: 'SENT', sentAt: new Date(), resendId, error: null } });
        remaining--;
      } catch (err: any) {
        if (err instanceof EmailError && err.status === 429) {
          await prisma.campaignSend.update({ where: { id: send.id }, data: { status: 'QUEUED' } });
          break;
        }
        await prisma.campaignSend.update({
          where: { id: send.id },
          data: { status: 'FAILED', error: String(err?.message || err).slice(0, 500) },
        });
        console.error('[MARKETING] send failed', send.id, err?.message || err);
      }
      if (remaining <= 0) break;
      await sleep(600);
    }

    const sending = await prisma.campaign.findMany({ where: { status: 'SENDING' }, select: { id: true } });
    for (const c of sending) {
      const pending = await prisma.campaignSend.count({ where: { campaignId: c.id, status: { in: ['QUEUED', 'SENDING'] } } });
      if (pending === 0) await prisma.campaign.update({ where: { id: c.id }, data: { status: 'SENT', sentAt: new Date() } });
    }
  } catch (e: any) {
    console.error('[MARKETING] queue error:', e?.message || e);
  } finally {
    queueRunning = false;
  }
}

// Resend knows whether an email was delivered or bounced; poll recent sends for that.
// Asks Resend what became of each email sent in the last 3 days that is not yet known to have arrived.
// The ones checked longest ago come first, so an email that stays "sent" for a while (a slow mail server)
// does not hold back the rest; one that was just sent waits a minute, since Resend has nothing yet.
let refreshing = false;
export async function refreshDeliveryStatuses() {
  if (refreshing) return;
  refreshing = true;
  try {
    await refreshOnce();
  } finally {
    refreshing = false;
  }
}
async function refreshOnce() {
  const sends = await prisma.campaignSend.findMany({
    where: { status: 'SENT', resendId: { not: null }, sentAt: { gte: new Date(Date.now() - 3 * 24 * 3600_000), lte: new Date(Date.now() - 60_000) } },
    orderBy: [{ statusCheckedAt: { sort: 'asc', nulls: 'first' } }, { sentAt: 'asc' }],
    take: 200,
  });
  for (const s of sends) {
    try {
      await prisma.campaignSend.update({ where: { id: s.id }, data: { statusCheckedAt: new Date() } });
      const { lastEvent } = await getResendDeliveryStatus(s.resendId!);
      if (['delivered', 'opened', 'clicked'].includes(lastEvent)) {
        await prisma.campaignSend.update({ where: { id: s.id }, data: { status: 'DELIVERED', deliveredAt: s.deliveredAt ?? new Date() } });
      } else if (lastEvent === 'bounced') {
        await prisma.campaignSend.update({ where: { id: s.id }, data: { status: 'BOUNCED' } });
        await prisma.contact.update({ where: { id: s.contactId }, data: { status: 'BOUNCED' } });
      } else if (lastEvent === 'complained') {
        await prisma.campaignSend.update({ where: { id: s.id }, data: { status: 'DELIVERED', unsubscribedAt: new Date() } });
        await prisma.contact.update({ where: { id: s.contactId }, data: { status: 'COMPLAINED', unsubscribedAt: new Date() } });
      }
    } catch (err: any) {
      // Too many questions at once: stop here and go on next round.
      if (err instanceof EmailError && err.status === 429) break;
    }
    await sleep(600);
  }
}

// Emails not yet sent (drafts, scheduled, the welcome automation) and saved templates
// still carry the old purple default; move them to the logo color. Sent ones stay as they were.
async function adoptBrandColor() {
  const campaigns = await prisma.$executeRaw`
    UPDATE "Campaign" SET design = replace(design::text, ${OLD_BRAND_COLOR}, ${BRAND_COLOR})::jsonb
    WHERE status::text IN ('DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED') AND position(${OLD_BRAND_COLOR} in design::text) > 0`;
  const templates = await prisma.$executeRaw`
    UPDATE "EmailTemplate" SET design = replace(design::text, ${OLD_BRAND_COLOR}, ${BRAND_COLOR})::jsonb
    WHERE position(${OLD_BRAND_COLOR} in design::text) > 0`;
  if (campaigns || templates) console.log(`[MARKETING] brand color updated in ${campaigns} campaigns, ${templates} templates`);
}

// The "פרסומת:" subject prefix became opt-in; drafts made while it was on by default get it switched off once.
async function adoptAdOptIn() {
  const KEY = 'ad_prefix_opt_in';
  if (await prisma.setting.findUnique({ where: { key: KEY } })) return;
  const { count } = await prisma.campaign.updateMany({ where: { kind: 'BROADCAST', status: 'DRAFT', markAsAd: true }, data: { markAsAd: false } });
  await prisma.setting.create({ data: { key: KEY, value: new Date().toISOString() } });
  console.log(`[MARKETING] ad prefix now opt-in; switched off in ${count} drafts`);
}

let workerStarted = false;
export function startMarketingWorker() {
  if (workerStarted) return;
  workerStarted = true;
  void adoptBrandColor().catch((e) => console.error('[MARKETING] brand color update:', e?.message || e));
  void adoptAdOptIn().catch((e) => console.error('[MARKETING] ad opt-in update:', e?.message || e));
  setInterval(() => void processQueue(), 60_000);
  setInterval(() => void refreshDeliveryStatuses().catch((e) => console.error('[MARKETING] status refresh:', e?.message || e)), 3 * 60_000);
  setTimeout(() => void processQueue(), 15_000);
}

// ── Welcome automation ──────────────────────────────────────────────────────

export async function getWelcomeCampaign() {
  const existing = await prisma.campaign.findFirst({ where: { kind: 'WELCOME' } });
  if (existing) return existing;
  const s = await getMarketingSettings();
  return prisma.campaign.create({
    data: {
      kind: 'WELCOME',
      name: 'מייל ברוכים הבאים',
      subject: 'המדריך לעמותה מנצחת מחכה לך',
      preheader: 'הנה המדריך שביקשת',
      markAsAd: false,
      status: 'PAUSED',
      design: welcomeDesign({ brand: s.brand, logoUrl: s.logoUrl, senderName: s.senderName, businessName: s.businessName }),
    },
  });
}

// People whose first request for the guide was since a time. A contact who was already in the system
// (imported, added by hand) counts on their first request; asking again does not count twice.
// Contacts from before guideRequestedAt existed fall back to when they were created.
export const GUIDE_REQUEST_METHODS = ['checkbox', 'form', 'email-request', 'email-request-no-list', 'email-reply'];
export const guideRequestsSince = (since: Date) => ({
  OR: [{ guideRequestedAt: { gte: since } }, { guideRequestedAt: null, createdAt: { gte: since }, consentMethod: { in: GUIDE_REQUEST_METHODS } }],
});
export const requestedAt = (c: { createdAt: Date; guideRequestedAt: Date | null }) => c.guideRequestedAt ?? c.createdAt;

// Someone who was already a contact asked for the guide: if they never got it, queue the welcome email;
// if they did, send it again on the same tracked row, unless it went out in the last 10 minutes.
export async function sendGuideAgain(contactId: string) {
  const welcome = await prisma.campaign.findFirst({ where: { kind: 'WELCOME', status: 'ACTIVE' } });
  if (!welcome || !(await sendingDomainStatus()).ready) return;
  const contact = await prisma.contact.findUnique({ where: { id: contactId } });
  if (!contact || contact.status !== 'SUBSCRIBED') return;
  const send = await prisma.campaignSend.findUnique({ where: { campaignId_contactId: { campaignId: welcome.id, contactId } } });
  if (!send) return enqueueWelcome(contactId, contact.email);
  if (['QUEUED', 'SENDING'].includes(send.status)) return;
  if (send.sentAt && Date.now() - send.sentAt.getTime() < 10 * 60_000) return;
  const [settings, base] = await Promise.all([getMarketingSettings(), getBaseUrl()]);
  const built = buildForSend(welcome, contact, send.id, welcome.baseUrl || base, settings);
  const resendId = await sendEmail(contact.email, built.subject, built.html, await campaignAttachments(welcome, settings), {
    logAs: 'המדריך (ביקש שוב)',
    logGroup: `campaign:${welcome.id}`,
    fromName: welcome.fromName || settings.senderName,
    replyTo: settings.replyTo || undefined,
    text: built.text,
    idempotencyKey: `again-${send.id}-${Math.floor(Date.now() / 600_000)}`,
    headers: {
      'List-Unsubscribe': `<${built.oneClickUrl}>${settings.replyTo ? `, <mailto:${settings.replyTo}?subject=unsubscribe>` : ''}`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  await prisma.campaignSend.update({
    where: { id: send.id },
    data: { status: 'SENT', sentAt: new Date(), resendId, error: null, statusCheckedAt: null },
  });
}

// ── Guide check: who asked for the guide, and did they get it ───────────────
// One person can get the guide two ways: the welcome email (tracked: opens, downloads) or, when they asked
// by email, a direct reply (MailRequest 'sent'). Everyone counts once.

export type GuideFate = 'got' | 'bounced' | 'waiting' | 'failed' | 'missing';

export async function guideCheck() {
  const welcome = await getWelcomeCampaign();
  const [people, sends, mailed, subscribed] = await Promise.all([
    prisma.contact.findMany({
      where: guideRequestsSince(new Date(0)),
      select: { id: true, name: true, email: true, status: true, consentMethod: true, source: true, createdAt: true, guideRequestedAt: true },
    }),
    prisma.campaignSend.findMany({ where: { campaignId: welcome.id }, select: { contactId: true, status: true, sentAt: true, error: true } }),
    prisma.mailRequest.findMany({ where: { status: 'sent' }, select: { contactId: true, email: true, createdAt: true } }),
    prisma.contact.findMany({ where: { status: 'SUBSCRIBED' }, select: { id: true, consentMethod: true } }),
  ]);
  // (Filtered here: SQL's NOT over empty fields would drop exactly the people this is looking for.)
  const asked = new Set(people.map((p) => p.id));
  const onListNotAsked = subscribed.filter((c) => !asked.has(c.id));
  const sendOf = new Map(sends.map((s) => [s.contactId, s]));
  const mailedAt = new Map<string, Date>();
  for (const m of mailed) for (const k of [m.contactId, m.email.toLowerCase()]) if (k && !mailedAt.has(k)) mailedAt.set(k, m.createdAt);
  const rows = people.map((c) => {
    const send = sendOf.get(c.id);
    const direct = mailedAt.get(c.id) || mailedAt.get(c.email.toLowerCase());
    let fate: GuideFate;
    let gotAt: Date | null = null;
    if (send && ['SENT', 'DELIVERED'].includes(send.status)) { fate = 'got'; gotAt = send.sentAt; }
    else if (direct) { fate = 'got'; gotAt = direct; }
    else if (send?.status === 'BOUNCED') fate = 'bounced';
    else if (send && ['QUEUED', 'SENDING'].includes(send.status)) fate = 'waiting';
    else if (send) fate = 'failed';
    else fate = 'missing';
    return { ...c, requestedAt: requestedAt(c), fate, gotAt, error: send?.error || null, byMail: !!c.consentMethod?.startsWith('email-') };
  });
  const by = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  const methodCount = (m: string) => onListNotAsked.filter((c) => (c.consentMethod || '') === m).length;
  return {
    welcomeActive: welcome.status === 'ACTIVE',
    requested: rows.length,
    onList: by((r) => r.status === 'SUBSCRIBED'),
    noConsent: by((r) => r.status === 'NO_CONSENT'),
    leftList: by((r) => ['UNSUBSCRIBED', 'COMPLAINED'].includes(r.status)),
    badAddress: by((r) => r.status === 'BOUNCED'),
    got: by((r) => r.fate === 'got'),
    bounced: by((r) => r.fate === 'bounced'),
    waiting: by((r) => r.fate === 'waiting'),
    notGot: rows.filter((r) => r.fate === 'failed' || r.fate === 'missing')
      .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime())
      .map((r) => ({ id: r.id, name: r.name, email: r.email, status: r.status, requestedAt: r.requestedAt, fate: r.fate, error: r.error, canSend: r.status === 'SUBSCRIBED' })),
    subscribedTotal: subscribed.length,
    subscribedNotAsked: { total: onListNotAsked.length, imported: methodCount('import'), manual: methodCount('manual'), other: onListNotAsked.length - methodCount('import') - methodCount('manual') },
    rows,
  };
}

export async function enqueueWelcome(contactId: string, email: string) {
  const welcome = await prisma.campaign.findFirst({ where: { kind: 'WELCOME', status: 'ACTIVE' } });
  if (!welcome) return;
  if (!(await sendingDomainStatus()).ready) return;
  await prisma.campaignSend.createMany({ data: [{ campaignId: welcome.id, contactId, email }], skipDuplicates: true });
  setTimeout(() => void processQueue(), 500);
}

// ── Stats ───────────────────────────────────────────────────────────────────

export interface CampaignStats {
  recipients: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  downloaded: number;
  unsubscribed: number;
  failed: number;
  pending: number;
  stopped: number;
  unconfirmed: number;
}

// The mark left on the emails that had not gone yet when the owner stopped a campaign.
export const STOPPED = 'השליחה נעצרה';

// Continues a stopped campaign: the emails that had not gone go out now, except to people who in the
// meantime got an email with the same subject (another copy of this campaign, for example).
export async function resumeCampaign(campaignId: string) {
  const { alreadyGot } = await sameSubjectCampaigns(campaignId);
  const stopped = await prisma.campaignSend.findMany({ where: { campaignId, status: 'SKIPPED', error: STOPPED }, select: { id: true, contactId: true } });
  const toSend = stopped.filter((s) => !alreadyGot.has(s.contactId)).map((s) => s.id);
  const gotElsewhere = stopped.length - toSend.length;
  if (gotElsewhere) {
    await prisma.campaignSend.updateMany({
      where: { id: { in: stopped.filter((s) => alreadyGot.has(s.contactId)).map((s) => s.id) } },
      data: { error: 'כבר קיבל מייל עם אותו נושא' },
    });
  }
  if (!toSend.length) return { queued: 0, gotElsewhere };
  await prisma.campaignSend.updateMany({ where: { id: { in: toSend } }, data: { status: 'QUEUED', error: null } });
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'SENDING' } });
  setTimeout(() => void processQueue(), 500);
  return { queued: toSend.length, gotElsewhere };
}

export async function statsByCampaign(ids?: string[]) {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT "campaignId",
      count(*)::int AS recipients,
      count(*) FILTER (WHERE status IN ('SENT','DELIVERED','BOUNCED'))::int AS sent,
      count(*) FILTER (WHERE status = 'DELIVERED')::int AS delivered,
      count("openedAt")::int AS opened,
      count("clickedAt")::int AS clicked,
      count("downloadedAt")::int AS downloaded,
      count("unsubscribedAt")::int AS unsubscribed,
      count(*) FILTER (WHERE status IN ('BOUNCED','FAILED'))::int AS failed,
      count(*) FILTER (WHERE status IN ('QUEUED','SENDING'))::int AS pending,
      count(*) FILTER (WHERE status = 'SKIPPED' AND error = ${STOPPED})::int AS stopped,
      count(*) FILTER (WHERE status = 'SENT')::int AS unconfirmed
    FROM "CampaignSend"
    ${ids && ids.length ? Prisma.sql`WHERE "campaignId" IN (${Prisma.join(ids)})` : Prisma.empty}
    GROUP BY "campaignId"`;
  const map = new Map<string, CampaignStats>();
  for (const r of rows) {
    const { campaignId, ...rest } = r;
    map.set(campaignId, rest as CampaignStats);
  }
  return map;
}

export const emptyStats: CampaignStats = { recipients: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, downloaded: 0, unsubscribed: 0, failed: 0, pending: 0, stopped: 0, unconfirmed: 0 };
