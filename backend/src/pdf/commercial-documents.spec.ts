import { NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { InvoicesService } from '../invoices/invoices.module';
import { PdfRendererService } from './pdf-renderer.service';
import {
  invoiceDocument,
  money,
  quoteDocument,
  type InvoiceForPdf,
} from './commercial-documents';

/**
 * The invoice and the quotation are what the customer holds, so their PDFs
 * come from the database, in the customer's currency, and a draft can never
 * pass for an issued tax invoice.
 */

const D = (v: number) => new Prisma.Decimal(v);
const opts = { currency: 'EGP', timeZone: 'Africa/Cairo' };

function invoice(overrides: Partial<InvoiceForPdf> = {}): InvoiceForPdf {
  return {
    reference: 'INV-2026-000001',
    status: 'PARTIALLY_PAID',
    issueDate: new Date('2026-09-01T10:00:00Z'),
    dueDate: new Date('2026-09-30T10:00:00Z'),
    subtotal: D(1000),
    taxRate: D(14),
    taxTotal: D(140),
    total: D(1140),
    amountPaid: D(400),
    customer: { name: 'مطعم النيل', taxNumber: '123-456-789' },
    contract: { reference: 'CON-2026-000003' },
    lines: [
      {
        description: 'مكافحة حشرات',
        quantity: D(2),
        unitPrice: D(500),
        lineTotal: D(1000),
      },
    ],
    payments: [
      {
        paidAt: new Date('2026-09-05T10:00:00Z'),
        method: 'CASH',
        amount: D(400),
        reference: 'R-1',
      },
      {
        paidAt: new Date('2026-09-06T10:00:00Z'),
        method: 'CHEQUE',
        amount: D(100),
        reversedAt: new Date(),
      },
    ],
    ...overrides,
  };
}

describe('commercial documents', () => {
  it('formats money with the currency in each language', () => {
    expect(money(D(1250), 'EGP', 'ar')).toBe('1,250.00 ج.م.');
    expect(money('99.5', 'EGP', 'en')).toBe('99.50 EGP');
  });

  it('prints the balance and leaves reversed payments out', () => {
    const doc = invoiceDocument(invoice(), 'en', opts);
    expect(doc.title).toBe('Tax invoice INV-2026-000001');
    expect(doc.totals?.map((t) => t.value)).toEqual([
      '1,000.00 EGP',
      '140.00 EGP',
      '400.00 EGP',
      '1,140.00 EGP',
      '740.00 EGP',
    ]);
    expect(doc.totals?.[1].label).toBe('Tax (14%)');
    const payments = doc.sections?.find((s) => s.title === 'Payments');
    expect(payments?.body).toContain('Cash');
    expect(payments?.body).not.toContain('Cheque');
    expect(doc.columns.filter((c) => c.align === 'end')).toHaveLength(3);
  });

  it('titles a draft so it is never taken for an issued tax invoice', () => {
    expect(
      invoiceDocument(invoice({ status: 'DRAFT' }), 'ar', opts).title,
    ).toBe('مسودة فاتورة INV-2026-000001');
  });

  it('lays a quotation out with the service name in the reader’s language', () => {
    const doc = quoteDocument(
      {
        reference: 'QT-2026-000001',
        status: 'SENT',
        createdAt: new Date('2026-09-01T10:00:00Z'),
        validUntil: null,
        terms: 'Valid for 30 days',
        subtotal: D(100),
        taxRate: D(0),
        taxTotal: D(0),
        total: D(100),
        customer: { name: 'ACME' },
        inspection: { site: { name: 'Main kitchen' } },
        lines: [
          {
            description: null,
            areaSqm: D(120),
            quantity: D(1),
            unitPrice: D(100),
            lineTotal: D(100),
            serviceType: { nameAr: 'مكافحة القوارض', nameEn: 'Rodent control' },
          },
        ],
      },
      'ar',
      opts,
    );
    expect(doc.rows[0].service).toBe('مكافحة القوارض');
    expect(doc.rows[0].area).toBe('120');
    expect(doc.sections?.[0]).toEqual({
      title: 'الشروط',
      body: 'Valid for 30 days',
    });
  });

  it('renders an invoice PDF from the database record', async () => {
    const prisma = {
      invoice: { findUnique: jest.fn().mockResolvedValue(invoice()) },
    };
    const company = {
      get: jest.fn().mockResolvedValue({ ...opts, nameAr: 'ش', nameEn: 'Co' }),
      userName: jest.fn().mockResolvedValue('Finance Clerk'),
    };
    const service = new InvoicesService(
      prisma as never,
      {} as never,
      {} as never,
      new PdfRendererService(),
      company as never,
    );
    const { buffer, title } = await service.documentPdf('inv-1', 'ar', {
      sub: 'u1',
    } as never);
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(title).toBe('فاتورة ضريبية INV-2026-000001');
    expect(company.userName).toHaveBeenCalledWith('u1');
  });

  it('answers 404 for an invoice that does not exist', async () => {
    const service = new InvoicesService(
      { invoice: { findUnique: jest.fn().mockResolvedValue(null) } } as never,
      {} as never,
      {} as never,
      new PdfRendererService(),
      { get: jest.fn(), userName: jest.fn() } as never,
    );
    await expect(
      service.documentPdf('missing', 'en', { sub: 'u1' } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
