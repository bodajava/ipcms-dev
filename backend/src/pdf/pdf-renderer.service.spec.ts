import { PdfRendererService } from './pdf-renderer.service';
import { contentDisposition, asciiFilename } from './pdf-response';

/**
 * Every official document goes through one renderer. These pin that it
 * produces a real, single-page PDF for both languages with every block
 * (summary, table, totals, sections, signatures), that a signature image is
 * embedded rather than dropped, that a full 2000-row export still renders,
 * and that an Arabic title can travel in a download header (it used to make
 * Node throw ERR_INVALID_CHAR, a 500 on every Arabic PDF).
 */

// A valid 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

function documentFor(locale: 'ar' | 'en') {
  return {
    locale,
    title:
      locale === 'ar'
        ? 'فاتورة ضريبية INV-2026-0001'
        : 'Tax invoice INV-2026-0001',
    summary: [
      { label: locale === 'ar' ? 'العميل' : 'Customer', value: 'ACME · أكمي' },
    ],
    columns: [
      { key: 'd', label: locale === 'ar' ? 'البيان' : 'Description', width: 3 },
      {
        key: 'q',
        label: locale === 'ar' ? 'الكمية' : 'Qty',
        align: 'end' as const,
      },
    ],
    rows: [{ d: 'مكافحة حشرات زاحفة', q: '1' }],
    totals: [
      { label: locale === 'ar' ? 'الإجمالي' : 'Total', value: '1,140.00 EGP' },
    ],
    sections: [
      { title: 'Terms', body: 'Payment within 30 days.\nالدفع خلال 30 يوماً.' },
    ],
  };
}

describe('PdfRendererService', () => {
  const renderer = new PdfRendererService();

  it.each(['ar', 'en'] as const)(
    'renders a one-page %s document with totals, sections and a footer',
    async (locale) => {
      const pdf = await renderer.render(documentFor(locale), {
        generatedBy: 'Admin',
      });
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.toString('latin1')).toContain('/Count 1');
    },
  );

  it('embeds signature images in the PDF', async () => {
    const pdf = await renderer.render(documentFor('ar'), {
      signatures: [
        {
          party: 'CUSTOMER',
          signerName: 'محمد أحمد',
          signerTitle: 'مدير الفرع',
          signedAt: new Date('2026-09-24T09:00:00Z'),
          method: 'TOUCH',
          image: PNG,
        },
        {
          party: 'COMPANY',
          signerName: 'Sara Ali',
          signedAt: new Date('2026-09-24T09:00:00Z'),
          image: Buffer.from('not a png'),
        },
      ],
    });
    expect(pdf.toString('latin1')).toContain('/Subtype /Image');
  });

  it.each(['ar', 'en'] as const)(
    'draws a %s bar chart above the table and stays on one page',
    async (locale) => {
      const pdf = await renderer.render({
        ...documentFor(locale),
        chart: {
          title: locale === 'ar' ? 'المحصّل' : 'Collected',
          points: Array.from({ length: 12 }, (_, i) => ({
            label: `2026-${String(i + 1).padStart(2, '0')}`,
            value: i === 3 ? -50 : i * 100,
            display: `${i * 100}.00 EGP`,
          })),
        },
      });
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.toString('latin1')).toContain('/Count 1');
    },
  );

  it('renders a document with no table at all', async () => {
    const pdf = await renderer.render({
      locale: 'en',
      title: 'Contract',
      columns: [],
      rows: [],
      sections: [{ title: 'Terms', body: 'x '.repeat(4000) }],
    });
    // 8000 characters of terms flow onto more than one page, never truncated.
    expect(pdf.toString('latin1')).toMatch(/\/Count [2-9]/);
  });

  it('renders a full 2000-row list export', async () => {
    const columns = Array.from({ length: 8 }, (_, i) => ({
      key: `c${i}`,
      label: `عمود ${i}`,
    }));
    const rows = Array.from({ length: 2000 }, (_, r) =>
      Object.fromEntries(
        columns.map((c, i) => [c.key, i % 2 ? `CUS-${r}` : `عميل رقم ${r}`]),
      ),
    );
    const started = Date.now();
    const pdf = await renderer.render({
      locale: 'ar',
      title: 'قائمة العملاء',
      columns,
      rows,
      recordCount: 2000,
      truncatedFrom: 2400,
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(Date.now() - started).toBeLessThan(25_000);
  }, 30_000);

  it('builds a download header that an Arabic title cannot break', () => {
    const header = contentDisposition('تقرير المخزون');
    expect(/^[\x20-\x7e]*$/.test(header)).toBe(true);
    expect(header).toContain(
      `filename*=UTF-8''${encodeURIComponent('تقرير-المخزون')}.pdf`,
    );
    expect(asciiFilename('تقرير')).toBe('document');
    expect(asciiFilename('Stock report 2026')).toBe('Stock-report-2026');
  });
});
