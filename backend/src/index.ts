import 'dotenv/config';
import { execSync } from 'child_process';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';
import rateLimit from 'express-rate-limit';
import cron from 'node-cron';
import multer from 'multer';
import { runNightlyBackup } from './services/backup';
import { UPLOAD_DIR } from './lib/uploads';
import { relOf, restoreMissing, sweepUploads } from './lib/fileStore';
import { startMarketingWorker } from './services/marketing';
import { startGuideMailWorker } from './services/guideMail';
import { alertsTick } from './services/alerts';
import { chargeDueMeetings } from './services/meetingBilling';
import { consultTick } from './services/consult';
import consultRoutes from './routes/consults';
import socialRoutes from './routes/social';
import sentEmailRoutes from './routes/sentEmails';
import { consultPublicRouter } from './routes/consultPublic';
import marketingRoutes from './routes/marketing';
import alertRoutes from './routes/alerts';
import { publicRouter, trackingRouter } from './routes/public';

import authRoutes from './routes/auth';
import clientRoutes from './routes/clients';
import meetingRoutes from './routes/meetings';
import summaryRoutes from './routes/summaries';
import taskRoutes from './routes/tasks';
import paymentRoutes from './routes/payments';
import documentRoutes from './routes/documents';
import searchRoutes from './routes/search';
import aiRoutes from './routes/ai';
import calendarRoutes from './routes/calendar';
import dashboardRoutes from './routes/dashboard';
import backupRoutes from './routes/backup';
import quoteRoutes from './routes/quotes';
import projectRoutes from './routes/projects';
import contractRoutes from './routes/contracts';
import settingsRoutes from './routes/settings';
import leadRoutes from './routes/leads';
import partnerRoutes from './routes/partners';
import invoiceRoutes from './routes/invoices';
import serviceRoutes from './routes/services';
import questionnaireRoutes, { questionnairePublicRouter } from './routes/questionnaires';
import { assistantAdminRouter, mountAssistant } from './assistant';
import { assistantHostDescription, assistantHostTools, assistantTaskStore, moveAssistantTasksIntoSystem } from './services/assistantHost';
import { socialInbox } from './services/socialFiles';
import { requireAuth, requireCoach } from './middleware/auth';

const app = express();
const PORT = process.env.PORT || 4000;

app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
// Questionnaire links are private: kept out of search engines, and their public API takes small bodies only
// (parsed here first, so the roomy parser below does not read them).
app.use(['/q/', '/api/public/q/'], (_req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); next(); });
app.use('/api/public/q', express.json({ limit: '300kb' }));
// The WhatsApp assistant (src/assistant). Mounted before the JSON parser, as it asks. It answers only the owner's number.
// ASSISTANT_OFF=1 turns it off entirely.
if (process.env.ASSISTANT_OFF !== '1') {
  mountAssistant(app, { hostTools: assistantHostTools, hostDescription: assistantHostDescription, tasks: assistantTaskStore, inbox: socialInbox, whatsapp: 'linked' });
}
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Called from landing pages on other domains and from inside emails, so these get their own open CORS.
const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // Generous: people behind a kosher filter (NetFree and the like) reach us from a few shared addresses.
  max: 300,
  message: { ok: false, error: 'rate-limited' },
  standardHeaders: true,
  legacyHeaders: false,
  // Removal is never refused: one-click requests from a mail provider all come from its few addresses.
  skip: (req) => /^\/(un|re)subscribe\//.test(req.path),
});
app.use('/api/public/consult', cors({ origin: true }), publicLimiter, consultPublicRouter);
// The intro questionnaire keeps answers as the client types: its own, roomier limit.
app.use('/api/public/q', rateLimit({ windowMs: 15 * 60 * 1000, max: 900, standardHeaders: true, legacyHeaders: false }), questionnairePublicRouter);
app.use('/api/public', cors({ origin: true }), publicLimiter, publicRouter);
// Landing-page views; generous, since one person browsing loads it once per page.
app.use('/api/t/m', rateLimit({ windowMs: 15 * 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false }));
app.use('/api/t/v.gif', rateLimit({ windowMs: 15 * 60 * 1000, max: 1500, standardHeaders: true, legacyHeaders: false }));
app.use('/api/t', trackingRouter);

app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173', credentials: true }));

// Rate limiting
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  message: { error: 'יותר מדי ניסיונות התחברות, נסה שוב בעוד 15 דקות' },
  standardHeaders: true,
  legacyHeaders: false,
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 200,
  message: { error: 'יותר מדי בקשות, נסה שוב בעוד דקה' },
  standardHeaders: true,
  legacyHeaders: false,
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { error: 'מגבלת AI הושגה, נסה שוב בעוד דקה' },
  standardHeaders: true,
  legacyHeaders: false,
});

const sendCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: 'נשלחו יותר מדי קודים, נסה שוב בעוד 15 דקות' },
  standardHeaders: true,
  legacyHeaders: false,
});

const verifyCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'יותר מדי ניסיונות, נסה שוב בעוד 15 דקות' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/auth/login', authLimiter);
app.post('/api/auth/magic', sendCodeLimiter);
app.use('/api/auth/magic/verify', verifyCodeLimiter);
app.use('/api/auth/otp', verifyCodeLimiter);
app.use('/api/auth/reset-password', verifyCodeLimiter);
app.use('/api/ai', aiLimiter);
app.use('/api/', apiLimiter);

// Serve uploaded files
// Files sent on WhatsApp and not filed yet are not served.
// Checked on the decoded path, so spellings like /uploads/%69nbox or /uploads//inbox don't get around it.
app.use('/uploads', (req, res, next) => {
  let rel: string | null = null;
  try { rel = relOf(req.path); } catch { /* broken encoding */ }
  if (!rel || rel.startsWith('inbox/')) return res.sendStatus(404);
  // A video from an email: ?download=1 saves it instead of playing it.
  if (req.query.download === '1' && rel.startsWith('video/')) res.attachment('video.mp4');
  next();
});
// A file the last deploy wiped from the disk is brought back from the database first.
app.use('/uploads', restoreMissing, express.static(UPLOAD_DIR, { index: false }));
// Never the app's own pages for a file that isn't there.
app.use('/uploads', (_req, res) => res.sendStatus(404));

// Serve built frontend (production)
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/meetings', meetingRoutes);
app.use('/api/summaries', summaryRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/backup', backupRoutes);
app.use('/api/quotes', quoteRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/contracts', contractRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/partners', partnerRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/services', serviceRoutes);
app.use('/api/questionnaires', questionnaireRoutes);
app.use('/api/marketing', marketingRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/consults', consultRoutes);
app.use('/api/social', socialRoutes);
app.use('/api/sent-emails', sentEmailRoutes);
app.use('/api/assistant-admin', requireAuth, requireCoach, assistantAdminRouter());

app.get('/api/health', (_, res) =>
  res.json({ ok: true, version: (process.env.RAILWAY_GIT_COMMIT_SHA || 'dev').slice(0, 7), files: 'disk + database' })
);

// The live campaign screen, added to the phone's home screen as its own icon: same app, its own manifest.
app.get('/live', (_req, res) => {
  fs.readFile(path.join(publicDir, 'index.html'), 'utf8', (err, html) => {
    if (err) return res.status(200).json({ ok: true, note: 'Frontend not built yet' });
    res.type('html').send(html.replace('href="/manifest.json"', 'href="/manifest-live.json"').replace(/<title>[^<]*<\/title>/, '<title>הקמפיין עכשיו</title>'));
  });
});

// SPA fallback — serve index.html for all non-API routes
app.get('*', (_req, res) => {
  const indexPath = path.join(publicDir, 'index.html');
  res.sendFile(indexPath, (err) => {
    if (err) res.status(200).json({ ok: true, note: 'Frontend not built yet' });
  });
});

app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'too-large' });
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'הקובץ גדול מדי' : 'שגיאה בהעלאת הקובץ' });
  }
  console.error('[ERROR]', req.method, req.path, err?.message || err);
  if (!res.headersSent) res.status(500).json({ error: 'שגיאת שרת' });
});

process.on('unhandledRejection', (reason: any) => console.error('[UNHANDLED]', reason?.message || reason));

async function bootstrap() {
  try {
    console.log('[STARTUP] Running prisma db push...');
    execSync('npx prisma db push --skip-generate', { stdio: 'inherit', timeout: 120_000 });
    console.log('[STARTUP] DB schema synced');
    moveAssistantTasksIntoSystem().catch((e) => console.error('[ASSISTANT] moving tasks failed:', e?.message || e));
    // Every uploaded file is also kept in the database; this copies anything not copied yet.
    const sweep = () => sweepUploads().catch((e) => console.error('[FILES] sweep failed:', e?.message || e));
    setTimeout(sweep, 20_000);
    setInterval(sweep, 5 * 60_000);
  } catch (e) {
    console.error('[STARTUP] prisma db push failed:', e);
  }

  try {
    const { PrismaClient } = await import('@prisma/client');
    const bcrypt = await import('bcryptjs');
    const prisma = new PrismaClient();
    // The password is owned by the user (Settings / "forgot password"); env vars only bootstrap the first account.
    const email = process.env.COACH_EMAIL?.trim().toLowerCase();
    const password = process.env.COACH_PASSWORD;
    if (email && password) {
      const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
      if (!existing) {
        const hash = await bcrypt.hash(password, 12);
        const name = process.env.COACH_NAME || 'המאמן';
        await prisma.user.create({ data: { email, password: hash, name, role: 'COACH' } });
        console.log('[STARTUP] Coach user created:', email);
      } else if (process.env.FORCE_RESET_PASSWORD === 'true') {
        const hash = await bcrypt.hash(password, 12);
        await prisma.user.update({ where: { id: existing.id }, data: { password: hash } });
        console.log('[STARTUP] Coach password force-reset (FORCE_RESET_PASSWORD=true):', existing.email);
      } else {
        console.log('[STARTUP] Coach user exists, password unchanged:', existing.email);
      }
    } else {
      console.log('[STARTUP] COACH_EMAIL/COACH_PASSWORD not set, skipping seed');
    }
    await prisma.$disconnect();
  } catch (e) {
    console.error('[STARTUP] Seed failed:', e);
  }

  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));

  startMarketingWorker();
  startGuideMailWorker();
  cron.schedule('* * * * *', () => {
    void alertsTick();
    consultTick().catch((e) => console.error('[CONSULT] tick failed:', e?.message || e));
    chargeDueMeetings().catch((e) => console.error('[BILLING] charging due meetings failed:', e?.message || e));
  }, { timezone: 'Asia/Jerusalem' });
  cron.schedule('0 3 * * *', runNightlyBackup, { timezone: 'Asia/Jerusalem' });
  console.log('[STARTUP] Nightly backup (email + Google Sheets) scheduled at 03:00 Asia/Jerusalem');
}

bootstrap();
