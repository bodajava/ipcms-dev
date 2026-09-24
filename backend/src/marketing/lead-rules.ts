import {
  LeadStatus,
  MarketingActivityKind,
} from '../../generated/prisma/enums';
import type { Prisma } from '../../generated/prisma/client';

/**
 * The lead pipeline's rules, as plain functions so the quotes module can
 * move a lead without depending on the marketing module, and so the
 * transition map is unit-testable on its own.
 *
 *   NEW → CONTACTED → QUALIFIED → QUOTED → WON
 *                  ↘      ↘         ↘
 *                          LOST  (reopened back to NEW or CONTACTED)
 *
 * QUOTED is reached only by creating a quote for the lead, and WON normally
 * by that quote being accepted: the pipeline then reflects what actually
 * happened, not what someone clicked.
 */

/** Manual moves the status endpoint allows. */
export const LEAD_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  NEW: [LeadStatus.CONTACTED, LeadStatus.QUALIFIED, LeadStatus.LOST],
  CONTACTED: [LeadStatus.QUALIFIED, LeadStatus.LOST],
  QUALIFIED: [LeadStatus.CONTACTED, LeadStatus.LOST],
  QUOTED: [LeadStatus.QUALIFIED, LeadStatus.WON, LeadStatus.LOST],
  WON: [],
  LOST: [LeadStatus.NEW, LeadStatus.CONTACTED],
};

/** Statuses a lead is still being worked in. */
export const OPEN_LEAD_STATUSES: LeadStatus[] = [
  LeadStatus.NEW,
  LeadStatus.CONTACTED,
  LeadStatus.QUALIFIED,
  LeadStatus.QUOTED,
];

/** Activity kinds that count as reaching the prospect. */
export const CONTACT_KINDS: MarketingActivityKind[] = [
  MarketingActivityKind.CALL,
  MarketingActivityKind.WHATSAPP,
  MarketingActivityKind.EMAIL,
  MarketingActivityKind.MEETING,
  MarketingActivityKind.SITE_VISIT,
];

/**
 * The last 10 digits of a phone number, so "+20 100 123 4567",
 * "01001234567" and "00201001234567" are recognised as the same person.
 */
export function normalizePhone(phone: string): string {
  const digits = (phone ?? '')
    // Arabic-Indic and Persian digits typed on an Arabic keyboard.
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');
  return digits.slice(-10);
}

interface Stamps {
  contactedAt?: Date | null;
  qualifiedAt?: Date | null;
  quotedAt?: Date | null;
  wonAt?: Date | null;
  lostAt?: Date | null;
}

const ORDER: LeadStatus[] = [
  LeadStatus.CONTACTED,
  LeadStatus.QUALIFIED,
  LeadStatus.QUOTED,
  LeadStatus.WON,
];

const STAMP: Record<string, keyof Stamps> = {
  CONTACTED: 'contactedAt',
  QUALIFIED: 'qualifiedAt',
  QUOTED: 'quotedAt',
  WON: 'wonAt',
  LOST: 'lostAt',
};

/**
 * The stage timestamps to write when a lead reaches `to`. Earlier stages it
 * skipped are back-filled (a lead qualified straight from NEW was also
 * contacted), and a stamp already set is never moved, so the funnel counts
 * each lead once per stage it reached.
 */
export function stageStamps(
  lead: Stamps,
  to: LeadStatus,
  now = new Date(),
): Stamps {
  const out: Stamps = {};
  if (to === LeadStatus.LOST) {
    out.lostAt = now;
    return out;
  }
  const upto = ORDER.indexOf(to);
  for (let i = 0; i <= upto; i++) {
    const key = STAMP[ORDER[i]];
    if (!lead[key]) out[key] = now;
  }
  return out;
}

type LeadTx = Pick<Prisma.TransactionClient, 'lead' | 'marketingActivity'>;

/**
 * Moves a lead to QUOTED (a quote was drafted for it) or WON (its quote was
 * accepted) inside the caller's transaction, with the STATUS_CHANGE row the
 * timeline shows. Does nothing if the lead is already there or past it.
 */
export async function advanceLead(
  tx: LeadTx,
  leadId: string,
  to: typeof LeadStatus.QUOTED | typeof LeadStatus.WON,
  userId: string,
  note: string,
) {
  const lead = await tx.lead.findUnique({ where: { id: leadId } });
  if (!lead) return null;
  if (lead.status === LeadStatus.WON) return lead;
  if (to === LeadStatus.QUOTED && lead.status === LeadStatus.QUOTED)
    return lead;
  // A quote accepted for a lead someone marked lost still wins it: the
  // contract is the stronger fact.
  const updated = await tx.lead.update({
    where: { id: leadId },
    data: {
      status: to,
      ...stageStamps(lead, to),
      ...(lead.status === LeadStatus.LOST
        ? { lostAt: null, lostReason: null }
        : {}),
    },
  });
  await tx.marketingActivity.create({
    data: {
      kind: MarketingActivityKind.STATUS_CHANGE,
      userId,
      leadId,
      customerId: lead.customerId,
      occurredAt: new Date(),
      fromStatus: lead.status,
      toStatus: to,
      notes: note,
    },
  });
  return updated;
}
