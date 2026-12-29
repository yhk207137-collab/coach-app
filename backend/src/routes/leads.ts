import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { requireAuth, requireCoach } from '../middleware/auth';
import { leadToClient, withClient } from '../services/crmFlow';
import { sendClientWelcomeEmail } from '../services/email';

const router = Router();

router.get('/', requireAuth, requireCoach, async (_req, res) => {
  try {
    const leads = await prisma.lead.findMany({
      include: { activities: { orderBy: { createdAt: 'desc' }, take: 5 } },
      orderBy: { updatedAt: 'desc' },
    });
    res.json(await withClient(leads));
  } catch { res.status(500).json({ error: 'Server error' }); }
});

router.post('/', requireAuth, requireCoach, async (req, res) => {
  try {
    const { fullName, email, phone, company, source, stage, notes, estimatedValue } = req.body;
    const lead = await prisma.lead.create({
      data: { fullName, email, phone, company, source, stage, notes, estimatedValue: estimatedValue ? parseFloat(estimatedValue) : undefined },
      include: { activities: true },
    });
    res.status(201).json(lead);
  } catch { res.status(500).json({ error: 'Server error' }); }
});

router.put('/:id', requireAuth, requireCoach, async (req, res) => {
  try {
    const { fullName, email, phone, company, source, stage, notes, estimatedValue } = req.body;
    const lead = await prisma.lead.update({
      where: { id: req.params.id },
      data: { fullName, email, phone, company, source, stage, notes, estimatedValue: estimatedValue !== undefined ? parseFloat(estimatedValue) : undefined },
      include: { activities: true },
    });
    res.json(lead);
  } catch { res.status(500).json({ error: 'Server error' }); }
});

router.post('/:id/to-client', requireAuth, requireCoach, async (req, res) => {
  try {
    const lead = await prisma.lead.findUnique({ where: { id: req.params.id } });
    if (!lead) return res.status(404).json({ error: 'הליד לא נמצא' });
    if (!lead.email && !lead.phone) return res.status(400).json({ error: 'צריך טלפון או מייל כדי לפתוח לקוח' });
    const done = await leadToClient(lead.id);
    if (!done) return res.status(404).json({ error: 'הליד לא נמצא' });
    if (req.body?.welcome === true && !done.existed && done.client.email) {
      sendClientWelcomeEmail(done.client.email, done.client.fullName)
        .catch((e) => console.error('[EMAIL] Client welcome failed:', e?.message || e));
    }
    res.json({ clientId: done.client.id, existed: done.existed });
  } catch (err: any) {
    console.error('[LEADS] to client failed:', err?.message || err);
    res.status(500).json({ error: 'ההמרה ללקוח נכשלה' });
  }
});

router.delete('/:id', requireAuth, requireCoach, async (req, res) => {
  try {
    await prisma.lead.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Server error' }); }
});

router.get('/:id/activities', requireAuth, requireCoach, async (req, res) => {
  try {
    const activities = await prisma.leadActivity.findMany({
      where: { leadId: req.params.id },
      orderBy: { createdAt: 'desc' },
    });
    res.json(activities);
  } catch { res.status(500).json({ error: 'Server error' }); }
});

router.post('/:id/activities', requireAuth, requireCoach, async (req, res) => {
  try {
    const { type, notes, dueDate } = req.body;
    const activity = await prisma.leadActivity.create({
      data: { leadId: req.params.id, type, notes, dueDate: dueDate ? new Date(dueDate) : undefined },
    });
    await prisma.lead.update({ where: { id: req.params.id }, data: { updatedAt: new Date() } });
    res.status(201).json(activity);
  } catch { res.status(500).json({ error: 'Server error' }); }
});

router.patch('/activities/:actId/done', requireAuth, requireCoach, async (req, res) => {
  try {
    const activity = await prisma.leadActivity.update({
      where: { id: req.params.actId },
      data: { done: true },
    });
    res.json(activity);
  } catch { res.status(500).json({ error: 'Server error' }); }
});

export default router;
