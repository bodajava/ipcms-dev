import { IsIn, IsOptional } from 'class-validator';
import { pdfLabels, type PdfLocale } from './pdf-labels';
import type { OfficialReportPdfDto } from './pdf.dto';

/**
 * Invoices and quotes are what the customer receives, so their PDFs are
 * built here from database rows, never from a payload the browser sends.
 * Pure functions: the services load the record, these lay it out.
 */

export class PdfLocaleQueryDto {
  @IsIn(['ar', 'en']) @IsOptional() locale?: PdfLocale;
}

type Decimalish = { toString(): string } | string | number | null | undefined;

const CURRENCY_LABEL: Record<string, { ar: string; en: string }> = {
  EGP: { ar: 'ج.م.', en: 'EGP' },
  SAR: { ar: 'ر.س.', en: 'SAR' },
  AED: { ar: 'د.إ.', en: 'AED' },
  USD: { ar: 'دولار', en: 'USD' },
};

export function money(value: Decimalish, currency: string, locale: PdfLocale) {
  const n = Number(value?.toString() ?? 0);
  const amount = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);
  const label = CURRENCY_LABEL[currency]?.[locale] ?? currency;
  return `${amount} ${label}`;
}

export function quantity(value: Decimalish) {
  const n = Number(value?.toString() ?? 0);
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(
    Number.isFinite(n) ? n : 0,
  );
}

export function isoDate(
  value: Date | string | null | undefined,
  timeZone: string,
) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function rate(value: Decimalish) {
  const n = Number(value?.toString() ?? 0);
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
}

export interface InvoiceForPdf {
  reference: string;
  status: keyof ReturnType<typeof pdfLabels>['invoiceStatus'];
  issueDate: Date;
  dueDate: Date;
  subtotal: Decimalish;
  taxRate: Decimalish;
  taxTotal: Decimalish;
  total: Decimalish;
  amountPaid: Decimalish;
  cancelReason?: string | null;
  customer: { name: string; taxNumber?: string | null };
  contract?: { reference: string } | null;
  lines: {
    description: string;
    quantity: Decimalish;
    unitPrice: Decimalish;
    lineTotal: Decimalish;
  }[];
  payments: {
    paidAt: Date;
    method: keyof ReturnType<typeof pdfLabels>['paymentMethod'];
    amount: Decimalish;
    reference?: string | null;
    reversedAt?: Date | null;
  }[];
}

export function invoiceDocument(
  invoice: InvoiceForPdf,
  locale: PdfLocale,
  opts: { currency: string; timeZone: string },
): OfficialReportPdfDto {
  const L = pdfLabels(locale);
  const T = L.invoice;
  const m = (v: Decimalish) => money(v, opts.currency, locale);
  const balance =
    Number(invoice.total?.toString() ?? 0) -
    Number(invoice.amountPaid?.toString() ?? 0);
  // A draft is not a tax invoice, and must never be mistaken for one.
  const title = `${invoice.status === 'DRAFT' ? T.draftTitle : T.title} ${invoice.reference}`;
  const payments = invoice.payments
    .filter((p) => !p.reversedAt)
    .map((p) =>
      [
        isoDate(p.paidAt, opts.timeZone),
        L.paymentMethod[p.method] ?? p.method,
        m(p.amount),
        p.reference ?? '',
      ]
        .filter(Boolean)
        .join('  ·  '),
    );
  return {
    locale,
    title,
    summary: [
      { label: T.customer, value: invoice.customer.name },
      ...(invoice.customer.taxNumber
        ? [{ label: T.customerTaxNo, value: invoice.customer.taxNumber }]
        : []),
      { label: T.reference, value: invoice.reference },
      { label: T.issueDate, value: isoDate(invoice.issueDate, opts.timeZone) },
      { label: T.dueDate, value: isoDate(invoice.dueDate, opts.timeZone) },
      {
        label: T.status,
        value: L.invoiceStatus[invoice.status] ?? invoice.status,
      },
      ...(invoice.contract
        ? [{ label: T.contract, value: invoice.contract.reference }]
        : []),
    ],
    columns: [
      { key: 'description', label: T.description, width: 3.2 },
      { key: 'quantity', label: T.quantity, align: 'end', width: 0.8 },
      { key: 'unitPrice', label: T.unitPrice, align: 'end', width: 1.3 },
      { key: 'lineTotal', label: T.lineTotal, align: 'end', width: 1.4 },
    ],
    rows: invoice.lines.map((l) => ({
      description: l.description,
      quantity: quantity(l.quantity),
      unitPrice: m(l.unitPrice),
      lineTotal: m(l.lineTotal),
    })),
    totals: [
      { label: T.subtotal, value: m(invoice.subtotal) },
      { label: T.tax(rate(invoice.taxRate)), value: m(invoice.taxTotal) },
      { label: T.paid, value: m(invoice.amountPaid) },
      { label: T.total, value: m(invoice.total) },
      { label: T.balance, value: m(balance) },
    ],
    sections: [
      ...(payments.length
        ? [{ title: T.payments, body: payments.join('\n') }]
        : []),
      ...(invoice.cancelReason
        ? [{ title: T.notes, body: invoice.cancelReason }]
        : []),
    ],
  };
}

export interface QuoteForPdf {
  reference: string;
  status: keyof ReturnType<typeof pdfLabels>['quoteStatus'];
  createdAt: Date;
  validUntil?: Date | null;
  terms?: string | null;
  notes?: string | null;
  title?: string | null;
  subtotal: Decimalish;
  discountAmount?: Decimalish;
  discountTotal?: Decimalish;
  taxRate: Decimalish;
  taxTotal: Decimalish;
  total: Decimalish;
  rejectedReason?: string | null;
  customer: { name: string; taxNumber?: string | null };
  site?: { name: string; city?: string | null } | null;
  inspection?: { site?: { name: string } | null } | null;
  createdBy?: { fullName: string } | null;
  lines: {
    description?: string | null;
    areaSqm?: Decimalish;
    quantity: Decimalish;
    unitPrice: Decimalish;
    discountRate?: Decimalish;
    lineTotal: Decimalish;
    serviceType: { nameAr: string; nameEn: string };
  }[];
}

export function quoteDocument(
  quote: QuoteForPdf,
  locale: PdfLocale,
  opts: { currency: string; timeZone: string },
): OfficialReportPdfDto {
  const L = pdfLabels(locale);
  const T = L.quote;
  const m = (v: Decimalish) => money(v, opts.currency, locale);
  const site = quote.site?.name ?? quote.inspection?.site?.name;
  const num = (v: Decimalish) => Number(v?.toString() ?? 0);
  const discountTotal = num(quote.discountTotal);
  const extra = num(quote.discountAmount);
  const lineDiscounts = discountTotal - extra;
  const anyLineDiscount = quote.lines.some((l) => num(l.discountRate) > 0);
  return {
    locale,
    title: `${T.title} ${quote.reference}`,
    ...(quote.title ? { subtitle: quote.title } : {}),
    summary: [
      { label: T.customer, value: quote.customer.name },
      ...(quote.customer.taxNumber
        ? [{ label: T.customerTaxNo, value: quote.customer.taxNumber }]
        : []),
      ...(site ? [{ label: T.site, value: site }] : []),
      { label: T.reference, value: quote.reference },
      { label: T.date, value: isoDate(quote.createdAt, opts.timeZone) },
      { label: T.validUntil, value: isoDate(quote.validUntil, opts.timeZone) },
      { label: T.status, value: L.quoteStatus[quote.status] ?? quote.status },
      ...(quote.createdBy
        ? [{ label: T.preparedBy, value: quote.createdBy.fullName }]
        : []),
    ],
    columns: [
      { key: 'service', label: T.service, width: 1.6 },
      { key: 'description', label: T.description, width: 2 },
      { key: 'area', label: T.area, align: 'end', width: 0.8 },
      { key: 'quantity', label: T.quantity, align: 'end', width: 0.7 },
      { key: 'unitPrice', label: T.unitPrice, align: 'end', width: 1.2 },
      ...(anyLineDiscount
        ? [
            {
              key: 'discount',
              label: T.discount,
              align: 'end' as const,
              width: 0.8,
            },
          ]
        : []),
      { key: 'lineTotal', label: T.lineTotal, align: 'end', width: 1.3 },
    ],
    orientation: 'portrait',
    rows: quote.lines.map((l) => ({
      service: locale === 'ar' ? l.serviceType.nameAr : l.serviceType.nameEn,
      description: l.description ?? '',
      area: l.areaSqm != null ? quantity(l.areaSqm) : '',
      quantity: quantity(l.quantity),
      unitPrice: m(l.unitPrice),
      ...(anyLineDiscount
        ? {
            discount: num(l.discountRate) > 0 ? `${rate(l.discountRate)}%` : '',
          }
        : {}),
      lineTotal: m(l.lineTotal),
    })),
    totals: [
      ...(discountTotal > 0
        ? [
            { label: T.gross, value: m(num(quote.subtotal) + discountTotal) },
            ...(lineDiscounts > 0.004
              ? [{ label: T.lineDiscounts, value: m(-lineDiscounts) }]
              : []),
            ...(extra > 0
              ? [{ label: T.extraDiscount, value: m(-extra) }]
              : []),
          ]
        : []),
      { label: T.subtotal, value: m(quote.subtotal) },
      { label: T.tax(rate(quote.taxRate)), value: m(quote.taxTotal) },
      { label: T.total, value: m(quote.total) },
    ],
    sections: [
      ...(quote.terms ? [{ title: T.terms, body: quote.terms }] : []),
      ...(quote.notes ? [{ title: T.notes, body: quote.notes }] : []),
      ...(quote.status === 'REJECTED' && quote.rejectedReason
        ? [{ title: T.rejectedReason, body: quote.rejectedReason }]
        : []),
    ],
  };
}
