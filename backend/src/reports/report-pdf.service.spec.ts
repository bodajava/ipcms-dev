import { ReportPdfService } from './report-pdf.service';

describe('ReportPdfService', () => {
  it('creates a single-page Arabic official report without footer spill pages', async () => {
    const pdf = await new ReportPdfService().create({
      locale: 'ar',
      title: 'تقرير المخزون',
      summary: [{ label: 'إجمالي الأصناف', value: '12' }],
      columns: [
        { key: 'code', label: 'الكود' },
        { key: 'name', label: 'الصنف' },
        { key: 'quantity', label: 'الكمية' },
      ],
      rows: [{ code: 'P-001', name: 'مبيد حشري', quantity: '12.5 لتر' }],
    });

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(10_000);
    expect(pdf.toString('latin1')).toContain('/Count 1');
  });
});
