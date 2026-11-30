// Checks a client's account against what it is made of. The account keeps running totals (a charge adds
// to "total", a payment adds to "paid"), so a total typed by hand or an old change can leave them off.
// Here they are recomputed from the meetings charged, the extra charges and the payments received.
import { prisma } from '../lib/prisma';

const round = (n: number) => Math.round(n * 100) / 100;
const israelDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const israelTime = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).format(d);

export type AccountIssue =
  | { kind: 'total'; recorded: number; expected: number; diff: number }
  | { kind: 'paid'; recorded: number; expected: number; diff: number }
  | { kind: 'undecided'; count: number; dates: string[]; price: number | null }
  | { kind: 'dupMeetings'; dates: string[] }
  | { kind: 'dupPayments'; items: { date: string; amount: number }[] };

async function load(clientId: string) {
  return prisma.client.findUnique({
    where: { id: clientId },
    select: {
      id: true, fullName: true, clientType: true, sessionPrice: true,
      meetings: { select: { id: true, date: true, type: true, chargeStatus: true, chargedAmount: true }, orderBy: { date: 'asc' } },
      payments: { select: { id: true, totalAmount: true, paidAmount: true, charges: { select: { amount: true } }, history: { select: { amount: true, date: true, isPaid: true } } } },
    },
  });
}

function analyse(client: NonNullable<Awaited<ReturnType<typeof load>>>, now = new Date()) {
  const p = client.payments[0];
  const charged = client.meetings.filter((m) => m.chargeStatus === 'CHARGED');
  const meetingSum = round(charged.reduce((t, m) => t + (m.chargedAmount || 0), 0));
  const chargesSum = round((p?.charges || []).reduce((t, c) => t + c.amount, 0));
  const received = (p?.history || []).filter((h) => h.isPaid);
  const paidSum = round(received.reduce((t, h) => t + h.amount, 0));
  const expectedTotal = round(meetingSum + chargesSum);
  const issues: AccountIssue[] = [];
  const perMeeting = client.clientType === 'SESSION';

  // The total is checked for clients who pay per meeting; for a project, a total typed by hand is the price.
  if (perMeeting && p && Math.abs(p.totalAmount - expectedTotal) >= 0.01) {
    issues.push({ kind: 'total', recorded: round(p.totalAmount), expected: expectedTotal, diff: round(p.totalAmount - expectedTotal) });
  }
  if (p && Math.abs(p.paidAmount - paidSum) >= 0.01) {
    issues.push({ kind: 'paid', recorded: round(p.paidAmount), expected: paidSum, diff: round(p.paidAmount - paidSum) });
  }
  if (perMeeting) {
    const waiting = client.meetings.filter((m) => m.date <= now && (!m.chargeStatus || m.chargeStatus === 'PENDING'));
    if (waiting.length) issues.push({ kind: 'undecided', count: waiting.length, dates: waiting.map((m) => israelDay(m.date)), price: client.sessionPrice });
  }
  // The same day and hour twice: most likely typed in twice.
  const seen = new Map<string, number>();
  for (const m of client.meetings) {
    const k = `${israelDay(m.date)} ${israelTime(m.date)}`;
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  const dupMeetings = [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  if (dupMeetings.length) issues.push({ kind: 'dupMeetings', dates: dupMeetings });
  const pays = new Map<string, number>();
  for (const h of received) {
    const k = `${israelDay(h.date)}|${h.amount}`;
    pays.set(k, (pays.get(k) || 0) + 1);
  }
  const dupPayments = [...pays.entries()].filter(([, n]) => n > 1).map(([k]) => ({ date: k.split('|')[0], amount: Number(k.split('|')[1]) }));
  if (dupPayments.length) issues.push({ kind: 'dupPayments', items: dupPayments });

  return {
    clientId: client.id,
    clientName: client.fullName,
    perMeeting,
    recorded: { total: round(p?.totalAmount ?? 0), paid: round(p?.paidAmount ?? 0) },
    computed: { total: expectedTotal, paid: paidSum, meetingSum, chargesSum, chargedCount: charged.length, meetingsCount: client.meetings.filter((m) => m.date <= now).length },
    issues,
  };
}

export async function checkAccount(clientId: string) {
  const client = await load(clientId);
  return client ? analyse(client) : null;
}

// Sets the running totals to what the meetings, charges and payments add up to. Undecided or doubled
// meetings and payments are the owner's to decide, so they are only reported, never changed here.
export async function fixAccount(clientId: string) {
  const result = await checkAccount(clientId);
  if (!result) return null;
  const data: { totalAmount?: number; paidAmount?: number } = {};
  if (result.issues.some((i) => i.kind === 'total')) data.totalAmount = result.computed.total;
  if (result.issues.some((i) => i.kind === 'paid')) data.paidAmount = result.computed.paid;
  if (Object.keys(data).length) await prisma.payment.update({ where: { clientId }, data });
  return checkAccount(clientId);
}

// Every client whose account does not add up (totals only; the per-client view shows the rest).
export async function accountsOff() {
  const ids = await prisma.payment.findMany({ select: { clientId: true } });
  const out = [];
  for (const { clientId } of ids) {
    const r = await checkAccount(clientId);
    if (r && r.issues.some((i) => i.kind === 'total' || i.kind === 'paid')) out.push(r);
  }
  return out;
}
