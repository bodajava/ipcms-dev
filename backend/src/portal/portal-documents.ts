import type { OfficialReportPdfDto } from '../pdf/pdf.dto';
import type { PortalService } from './portal.service';
import { quantityWithUnit } from '../common/unit-labels';
import { localIsoDay } from '../common/date-range';

type ServiceReport = Awaited<ReturnType<PortalService['serviceReport']>>;

const L = {
  ar: {
    title: (ref: string) => `تقرير الخدمة ${ref}`,
    site: 'الموقع',
    date: 'تاريخ التنفيذ',
    technician: 'الفني',
    service: 'الخدمة',
    visit: 'الزيارة',
    product: 'المادة',
    ingredient: 'المادة الفعالة',
    batch: 'التشغيلة',
    quantity: 'الكمية',
    dosage: 'الجرعة',
    notes: 'ما تم تنفيذه',
    advice: 'إرشادات ما بعد الخدمة',
    findings: 'المشاهدات',
  },
  en: {
    title: (ref: string) => `Service report ${ref}`,
    site: 'Site',
    date: 'Serviced on',
    technician: 'Technician',
    service: 'Service',
    visit: 'Visit',
    product: 'Product',
    ingredient: 'Active ingredient',
    batch: 'Batch',
    quantity: 'Quantity',
    dosage: 'Dosage',
    notes: 'Work done',
    advice: 'After-service advice',
    findings: 'Findings',
  },
} as const;

const SEVERITY = {
  ar: { LOW: 'منخفضة', MEDIUM: 'متوسطة', HIGH: 'عالية', CRITICAL: 'حرجة' },
  en: { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', CRITICAL: 'Critical' },
} as const;

/**
 * A released service report as the shared official PDF, built only from the
 * portal's customer-scoped read: the customer never gets to send the text
 * that goes on the letterhead.
 */
export function serviceReportDocument(
  report: ServiceReport,
  locale: 'ar' | 'en',
): OfficialReportPdfDto {
  const t = L[locale];
  const name = (x: { nameAr: string; nameEn: string } | null | undefined) =>
    x ? (locale === 'ar' ? x.nameAr : x.nameEn) : '—';
  const day = (d: Date | null) => (d ? localIsoDay(d) : '—');
  const findings = report.observations
    .map(
      (o) =>
        `${name(o.pestType)} — ${SEVERITY[locale][o.severity]}${o.locationNote ? ` (${o.locationNote})` : ''}`,
    )
    .join('\n');
  return {
    locale,
    title: t.title(report.reference),
    subtitle: report.visit.site.name,
    summary: [
      {
        label: t.site,
        value: `${report.visit.site.name}, ${report.visit.site.city}`,
      },
      { label: t.date, value: day(report.completedAt) },
      { label: t.technician, value: report.visit.technician?.fullName ?? '—' },
      { label: t.service, value: name(report.visit.serviceType) },
      { label: t.visit, value: report.visit.reference },
    ],
    columns: [
      { key: 'product', label: t.product, width: 2 },
      { key: 'ingredient', label: t.ingredient, width: 1.5 },
      { key: 'batch', label: t.batch },
      { key: 'quantity', label: t.quantity, align: 'end' },
      { key: 'dosage', label: t.dosage, width: 1.5 },
    ],
    rows: report.materials.map((m) => ({
      product: name(m.batch.product),
      ingredient: m.batch.product.activeIngredient ?? '—',
      batch: m.batch.batchNo,
      quantity: quantityWithUnit(m.quantity, m.batch.product.unit, locale),
      dosage: m.dosageNote ?? '—',
    })),
    sections: [
      ...(findings ? [{ title: t.findings, body: findings }] : []),
      ...(report.treatmentNotes
        ? [{ title: t.notes, body: report.treatmentNotes }]
        : []),
      ...(report.postServiceAdvice
        ? [{ title: t.advice, body: report.postServiceAdvice }]
        : []),
    ],
  };
}
