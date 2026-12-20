// Pictures and videos of the social posts, through WhatsApp:
// what the owner sends the assistant is kept in an inbox until it is filed under a post,
// and what he asks for ("מה העליתי ב-3 בדצמבר") is sent back to him.
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { UPLOAD_DIR } from '../lib/uploads';
import { dropFile, ensureLocal, keepFile, relOf } from '../lib/fileStore';
import { addDays, DAY_RE, israelDay } from './social';
import type { HostTool } from '../assistant';
import type { FileInbox } from '../assistant/host';
import { sendFileToOwner } from '../assistant/waweb';

const INBOX = path.join(UPLOAD_DIR, 'inbox');
const KEEP_UNFILED_DAYS = 3;
const EXT: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic',
  'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/3gpp': '.3gp', 'video/webm': '.webm',
};
const PLATFORM_HE: Record<string, string> = { WHATSAPP: 'סטטוס וואטסאפ', LINKEDIN: 'לינקדאין' };

/** Files not filed within a few days are dropped, so the inbox does not grow. */
async function sweepInbox() {
  const old = Date.now() - KEEP_UNFILED_DAYS * 86_400_000;
  for (const f of await fs.promises.readdir(INBOX).catch(() => [] as string[])) {
    const p = path.join(INBOX, f);
    const s = await fs.promises.stat(p).catch(() => null);
    if (s && s.mtimeMs < old) await fs.promises.unlink(p).catch(() => undefined);
  }
}

export const socialInbox: FileInbox = {
  async keep({ data, mime, name }) {
    await fs.promises.mkdir(INBOX, { recursive: true });
    sweepInbox().catch(() => undefined);
    const ext = EXT[mime] || path.extname(name || '').toLowerCase() || '';
    const ref = `${uuidv4().slice(0, 8)}${ext}`;
    const dest = path.join(INBOX, ref);
    if (Buffer.isBuffer(data)) await fs.promises.writeFile(dest, data);
    else await pipeline(data as Readable, fs.createWriteStream(dest));
    // The original name and type travel with it, for when it is filed.
    await fs.promises.writeFile(`${dest}.json`, JSON.stringify({ mime, name: name || null }));
    return ref;
  },
};

/** "file:ab12cd34.jpg" or "ab12cd34.jpg" → the inbox file, or null. */
async function fromInbox(ref: string) {
  const id = path.basename(String(ref).replace(/^file:/, '').trim());
  if (!id || id.endsWith('.json')) return null;
  const p = path.join(INBOX, id);
  if (!fs.existsSync(p)) return null;
  const meta = JSON.parse(await fs.promises.readFile(`${p}.json`, 'utf8').catch(() => '{}'));
  return { id, path: p, mime: String(meta.mime || 'application/octet-stream'), name: meta.name as string | null };
}

const showPost = (p: { id: string; platform: string; day: string; text: string; posted: boolean; views: number | null; fileUrl: string | null; fileType: string | null }) => ({
  id: p.id,
  day: p.day,
  platform: PLATFORM_HE[p.platform] || p.platform,
  posted: p.posted,
  text: p.text.length > 300 ? `${p.text.slice(0, 300)}…` : p.text,
  views: p.views,
  file: p.fileUrl ? (p.fileType?.startsWith('video/') ? 'סרטון' : p.fileType?.startsWith('image/') ? 'תמונה' : 'קובץ') : null,
});

export const socialFileTools: HostTool[] = [
  {
    name: 'social_save_file',
    kind: 'act',
    description:
      'File a picture or video the owner sent on WhatsApp (a file:… reference from his message) under his social posts, in the place it belongs: the post of that platform on that day. ' +
      'If he says nothing else, it is what he put on his WhatsApp status today. If that post already has a file, nothing changes and you get back hasFile: ask him whether to replace it (replace=true). ' +
      'If he sent several, call once per file; a second one for the same platform and day becomes its own post (asNewPost=true). The caption he wrote with it, if it is the post text, goes in text.',
    input: {
      file: z.string().describe('The file:… reference from his message'),
      platform: z.enum(['WHATSAPP', 'LINKEDIN']).default('WHATSAPP').describe('WHATSAPP = his WhatsApp status; LINKEDIN = LinkedIn'),
      day: z.string().optional().describe('YYYY-MM-DD, Israel time; default today'),
      text: z.string().optional().describe('The post text, if he gave it'),
      postId: z.string().optional().describe('A specific post (from social_find), instead of platform and day'),
      replace: z.boolean().optional(),
      asNewPost: z.boolean().optional(),
    },
    run: async ({ file, platform, day, text, postId, replace, asNewPost }) => {
      const f = await fromInbox(file);
      if (!f) return { error: `הקובץ ${file} כבר לא בתיבה (נשמר לפני יותר מ-${KEEP_UNFILED_DAYS} ימים, או כבר שויך). בקש ממנו לשלוח שוב.` };
      const today = israelDay(new Date());
      const d = day && DAY_RE.test(day) ? day : today;
      let post = postId
        ? await prisma.socialPost.findUnique({ where: { id: postId } })
        : asNewPost
          ? null
          : // The post of that day: one without a file first, then one that went up.
            (await prisma.socialPost.findFirst({ where: { platform, day: d, fileUrl: null }, orderBy: [{ posted: 'desc' }, { createdAt: 'asc' }] })) ||
            (await prisma.socialPost.findFirst({ where: { platform, day: d }, orderBy: { createdAt: 'asc' } }));
      if (postId && !post) return { error: 'הפוסט לא נמצא' };
      if (post?.fileUrl && !replace) return { hasFile: true, post: showPost(post), note: 'Ask whether to replace its file, or to keep this one as a new post of that day (asNewPost=true).' };

      const name = `${uuidv4()}${path.extname(f.id)}`;
      await fs.promises.rename(f.path, path.join(UPLOAD_DIR, name));
      await fs.promises.unlink(`${f.path}.json`).catch(() => undefined);
      await keepFile(name, f.mime);
      const fileData = { fileUrl: `/uploads/${name}`, fileName: f.name || name, fileType: f.mime };
      const went = d <= today;
      if (post) {
        const oldUrl = post.fileUrl;
        post = await prisma.socialPost.update({
          where: { id: post.id },
          data: { ...fileData, ...(text && !post.text.trim() ? { text } : {}), ...(went && !post.posted ? { posted: true, postedAt: new Date() } : {}) },
        });
        if (oldUrl?.startsWith('/uploads/')) dropFile(relOf(oldUrl)).catch(() => undefined);
      } else {
        post = await prisma.socialPost.create({ data: { platform, day: d, text: text || '', posted: went, postedAt: went ? new Date() : null, ...fileData } });
      }
      return { saved: true, post: showPost(post), link: '/social' };
    },
  },
  {
    name: 'social_find',
    kind: 'read',
    description:
      'His social posts (WhatsApp status, LinkedIn) between two days: text, whether it went up, views, and whether it has a picture or video. Use it for "מה העליתי ב...", before social_send_files.',
    input: {
      from: z.string().describe('First day, YYYY-MM-DD (Israel)'),
      to: z.string().optional().describe('Last day, YYYY-MM-DD; default = from'),
      platform: z.enum(['WHATSAPP', 'LINKEDIN']).optional(),
      onlyPosted: z.boolean().default(true).describe('false = also planned posts that did not go up'),
    },
    run: async ({ from, to, platform, onlyPosted }) => {
      if (!DAY_RE.test(from)) return { error: 'תאריך לא תקין' };
      const end = to && DAY_RE.test(to) ? to : from;
      const last = end < from ? from : end > addDays(from, 92) ? addDays(from, 92) : end;
      const posts = await prisma.socialPost.findMany({
        where: { day: { gte: from, lte: last }, ...(platform ? { platform } : {}), ...(onlyPosted !== false ? { posted: true } : {}) },
        orderBy: [{ day: 'asc' }, { createdAt: 'asc' }],
        take: 60,
      });
      return { from, to: last, count: posts.length, posts: posts.map(showPost) };
    },
  },
  {
    name: 'social_send_files',
    kind: 'act',
    description:
      'Send him on WhatsApp the pictures and videos of some posts (ids from social_find), each with its day, platform and text as the caption. Use it when he asks to get what he uploaded. Posts with no file: give him their text in your answer.',
    input: { postIds: z.array(z.string()).min(1).max(10) },
    run: async ({ postIds }) => {
      const posts = await prisma.socialPost.findMany({ where: { id: { in: postIds } }, orderBy: [{ day: 'asc' }, { createdAt: 'asc' }] });
      const sent: string[] = [];
      const missing: { id: string; day: string; why: string }[] = [];
      for (const p of posts) {
        const local = p.fileUrl?.startsWith('/uploads/') ? path.join(UPLOAD_DIR, path.basename(p.fileUrl)) : null;
        if (!local) { missing.push({ id: p.id, day: p.day, why: 'no file' }); continue; }
        if (!(await ensureLocal(relOf(p.fileUrl)))) { missing.push({ id: p.id, day: p.day, why: 'the file is no longer on the server' }); continue; }
        const caption = [`${PLATFORM_HE[p.platform] || p.platform} · ${p.day.split('-').reverse().join('.')}`, p.text.slice(0, 900)].filter(Boolean).join('\n');
        const ok = await sendFileToOwner({ path: local, mime: p.fileType || 'application/octet-stream', name: p.fileName || undefined, caption });
        if (!ok) return { error: 'הוואטסאפ של העוזר לא מחובר כרגע', sent };
        sent.push(p.id);
      }
      return { sent: sent.length, missing, note: sent.length ? 'The files are already in the chat: do not repeat their captions.' : undefined };
    },
  },
];
