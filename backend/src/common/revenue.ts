import { InvoiceStatus } from '../../generated/prisma/enums';

/**
 * What counts as revenue: an invoice that was actually issued. A draft is
 * not a sale yet and a cancelled one never was. One list for every figure
 * that says "invoiced" — the dashboard, the reports center and the
 * revenue-and-expenses panel — so their totals agree with the ledger.
 */
export const REVENUE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIALLY_PAID,
  InvoiceStatus.PAID,
  InvoiceStatus.OVERDUE,
];
