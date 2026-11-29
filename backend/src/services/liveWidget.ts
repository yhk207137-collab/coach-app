// A tiny read-only page for a home-screen widget app: today's sign-ups, downloads and opened guide
// emails. It sits behind a secret link (no login, no names, only three numbers).
import crypto from 'crypto';
import { prisma } from '../lib/prisma';

const TOKEN_KEY = 'live_widget_token';
const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

export async function widgetToken(renew = false) {
  const row = renew ? null : await prisma.setting.findUnique({ where: { key: TOKEN_KEY } });
  if (row) return row.value;
  const value = crypto.randomBytes(18).toString('base64url');
  await prisma.setting.upsert({ where: { key: TOKEN_KEY }, create: { key: TOKEN_KEY, value }, update: { value } });
  return value;
}

export async function isWidgetToken(token: string) {
  const row = await prisma.setting.findUnique({ where: { key: TOKEN_KEY } });
  return !!row && token.length > 10 && crypto.timingSafeEqual(Buffer.from(row.value), Buffer.from(token.padEnd(row.value.length).slice(0, row.value.length)));
}

export async function widgetNumbers(now = new Date()) {
  const since = new Date(now.getTime() - 36 * 3600_000);
  const today = day(now);
  const [joined, downloads, opened] = await Promise.all([
    prisma.contact.findMany({ where: { createdAt: { gte: since }, consentMethod: { in: ['checkbox', 'form', 'email-request', 'email-request-no-list', 'email-reply'] } }, select: { createdAt: true } }),
    prisma.$queryRaw<{ at: Date }[]>`SELECT min("downloadedAt") AS at FROM "CampaignSend" WHERE "downloadedAt" IS NOT NULL GROUP BY "contactId" HAVING min("downloadedAt") >= ${since}`,
    prisma.$queryRaw<{ at: Date }[]>`
      SELECT min(s."openedAt") AS at FROM "CampaignSend" s JOIN "Campaign" c ON c.id = s."campaignId"
      WHERE c.kind = 'WELCOME' AND s."openedAt" IS NOT NULL GROUP BY s."contactId" HAVING min(s."openedAt") >= ${since}`,
  ]);
  return {
    signups: joined.filter((c) => day(c.createdAt) === today).length,
    downloads: downloads.filter((d) => day(d.at) === today).length,
    opened: opened.filter((d) => day(d.at) === today).length,
    at: now,
  };
}

export function widgetHtml(n: { signups: number; downloads: number; opened: number; at: Date }) {
  const time = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).format(n.at);
  const box = (v: number, label: string, strong = false) =>
    `<div class="b${strong ? ' s' : ''}"><div class="n">${v}</div><div class="l">${label}</div></div>`;
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="300">
<meta name="robots" content="noindex"><title>היום</title>
<style>
html,body{margin:0;height:100%;background:#0A1E3C;color:#fff;font-family:Arial,Helvetica,sans-serif}
.w{height:100%;display:flex;flex-direction:column;justify-content:center;gap:4px;padding:6px;box-sizing:border-box}
.r{display:flex;gap:6px}
.b{flex:1;background:rgba(255,255,255,.1);border-radius:12px;text-align:center;padding:6px 2px}
.s{background:#5CE1E6;color:#0A1E3C}
.n{font-size:clamp(20px,9vw,44px);font-weight:700;line-height:1.05}
.l{font-size:clamp(10px,3.2vw,14px);opacity:.85}
.t{font-size:10px;opacity:.55;text-align:center}
</style></head><body><div class="w"><div class="r">${box(n.signups, 'נרשמו', true)}${box(n.downloads, 'הורידו')}${box(n.opened, 'פתחו מייל')}</div><div class="t">היום · ${time}</div></div></body></html>`;
}
