// The path a person takes: mailing contact → lead → client. The three are separate records;
// the same email or phone is the same person, so nobody is entered twice.
import { prisma } from '../lib/prisma';
import { phoneDigits } from './consult';

type Reach = { email?: string | null; phone?: string | null };

const samePerson = (a: Reach, b: Reach) => {
  const email = (v?: string | null) => String(v || '').trim().toLowerCase();
  if (email(a.email) && email(a.email) === email(b.email)) return true;
  const phone = phoneDigits(a.phone);
  return phone.length >= 9 && phone === phoneDigits(b.phone);
};

const slim = { id: true, email: true, phone: true } as const;
const people = () => Promise.all([
  prisma.lead.findMany({ select: { ...slim, stage: true }, orderBy: { updatedAt: 'desc' } }),
  prisma.client.findMany({ select: slim, orderBy: { createdAt: 'asc' } }),
]);

export interface CrmLink { leadId: string | null; leadStage: string | null; clientId: string | null }

// Where each contact stands in the CRM, for the contacts list and card.
export async function withCrm<T extends Reach>(contacts: T[]): Promise<(T & { crm: CrmLink })[]> {
  const [leads, clients] = await people();
  return contacts.map((c) => {
    const lead = leads.find((l) => samePerson(l, c));
    const client = clients.find((x) => samePerson(x, c));
    return { ...c, crm: { leadId: lead?.id || null, leadStage: lead?.stage || null, clientId: client?.id || null } };
  });
}

// Adds the client card each lead already has, if any.
export async function withClient<T extends Reach>(leads: T[]): Promise<(T & { clientId: string | null })[]> {
  const clients = await prisma.client.findMany({ select: slim, orderBy: { createdAt: 'asc' } });
  return leads.map((l) => ({ ...l, clientId: clients.find((c) => samePerson(c, l))?.id || null }));
}

export const LEAD_REASONS: Record<string, string> = {
  call: 'התקשר/ה אליי',
  meeting: 'קבענו פגישה',
  reply: 'ענה/תה למייל',
  other: 'אחר',
};

// Opens a lead from a mailing contact, or joins the lead the person already has. The contact stays on
// the mailing list exactly as it was.
export async function contactToLead(contactId: string, input: { phone?: string; company?: string; reason?: string; note?: string }) {
  const contact = await prisma.contact.findUnique({ where: { id: contactId } });
  if (!contact) return null;
  const phone = String(input.phone || '').trim() || contact.phone || null;
  const company = String(input.company || '').trim() || null;
  const reason = LEAD_REASONS[String(input.reason || '')] || null;
  const note = String(input.note || '').trim().slice(0, 1000);

  const [leads] = await people();
  const found = leads.find((l) => samePerson(l, { email: contact.email, phone }));
  const full = found && (await prisma.lead.findUnique({ where: { id: found.id } }));
  const story = [`הגיע/ה מאנשי הקשר לדיוור${reason ? `: ${reason}` : ''}`, note].filter(Boolean).join('\n');

  return prisma.$transaction(async (tx) => {
    if (phone && phone !== contact.phone) await tx.contact.update({ where: { id: contact.id }, data: { phone } });
    const lead = full
      ? await tx.lead.update({
          where: { id: full.id },
          data: {
            email: full.email || contact.email, phone: full.phone || phone, company: full.company || company,
            // Someone who came back is not cold or lost any more; a further stage stays as it is.
            ...(['COLD', 'LOST'].includes(full.stage) ? { stage: 'WARM' as const } : {}),
          },
        })
      : await tx.lead.create({
          data: {
            fullName: contact.name || contact.email, email: contact.email, phone, company,
            source: contact.source ? `דיוור (${contact.source})` : 'דיוור', stage: 'WARM', notes: contact.notes,
          },
        });
    await tx.leadActivity.create({ data: { leadId: lead.id, type: input.reason === 'call' ? 'call' : input.reason === 'meeting' ? 'meeting' : 'note', notes: story } });
    return { lead, existed: !!full };
  });
}

// Closes a lead as a client. Someone who already has a client card is joined to it, not entered twice.
export async function leadToClient(leadId: string) {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return null;
  const [, clients] = await people();
  const found = clients.find((c) => samePerson(c, lead));
  return prisma.$transaction(async (tx) => {
    const client = found
      ? await tx.client.findUniqueOrThrow({ where: { id: found.id } })
      : await tx.client.create({
          data: {
            fullName: lead.fullName, email: lead.email?.trim().toLowerCase() || null, phone: lead.phone || null,
            businessName: lead.company || null, notes: lead.notes || null,
          },
        });
    await tx.lead.update({ where: { id: lead.id }, data: { stage: 'WON' } });
    await tx.leadActivity.create({ data: { leadId: lead.id, type: 'note', notes: found ? 'חובר/ה לכרטיס הלקוח הקיים' : 'הפך/ה ללקוח' } });
    return { client, existed: !!found };
  });
}

// Straight from the mailing list to a client. Goes through a lead, so the person's history is kept.
export async function contactToClient(contactId: string) {
  const contact = await prisma.contact.findUnique({ where: { id: contactId } });
  if (!contact) return null;
  const [leads] = await people();
  const leadId = leads.find((l) => samePerson(l, contact))?.id || (await contactToLead(contactId, {}))?.lead.id;
  return leadId ? leadToClient(leadId) : null;
}
