import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { requireAuth, requireCoach, AuthRequest } from '../middleware/auth';

const router = Router();

router.get('/', requireAuth, requireCoach, async (req: AuthRequest, res) => {
  try {
    const { clientId, status } = req.query;
    const tasks = await prisma.task.findMany({
      where: {
        ...(clientId ? { clientId: clientId as string } : {}),
        // OPEN = everything not done yet
        ...(status === 'OPEN' ? { status: { not: 'COMPLETED' as const } } : status ? { status: status as any } : {}),
      },
      include: { client: { select: { fullName: true } } },
      orderBy: [{ status: 'asc' }, { dueDate: 'asc' }],
    });
    res.json(tasks);
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/', requireAuth, requireCoach, async (req: AuthRequest, res) => {
  try {
    const { clientId, meetingId, projectId, subProjectId, title, description, dueDate, status } = req.body;
    const task = await prisma.task.create({
      // No client = the owner's own task.
      data: { clientId: clientId || null, meetingId: meetingId || null, projectId: projectId || null, subProjectId: subProjectId || null, title, description, dueDate: dueDate ? new Date(dueDate) : undefined, status },
    });
    res.status(201).json(task);
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

router.put('/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const task = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!task) return res.status(404).json({ error: 'Not found' });

    if (req.user?.role === 'CLIENT') {
      if (req.user.clientId !== task.clientId) return res.status(403).json({ error: 'Forbidden' });
      const updated = await prisma.task.update({
        where: { id: req.params.id },
        data: { status: req.body.status },
      });
      return res.json(updated);
    }

    const { title, description, dueDate, status, clientId } = req.body;
    const updated = await prisma.task.update({
      where: { id: req.params.id },
      data: { title, description, dueDate: dueDate === undefined ? undefined : dueDate ? new Date(dueDate) : null, status, ...(clientId !== undefined ? { clientId: clientId || null } : {}) },
    });
    res.json(updated);
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

router.delete('/:id', requireAuth, requireCoach, async (req: AuthRequest, res) => {
  try {
    await prisma.task.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

export default router;
