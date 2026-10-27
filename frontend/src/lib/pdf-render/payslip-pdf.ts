import type { OfficialReportPdfDto, PdfLocale } from './pdf-types';

/**
 * Payslip and payroll-register PDFs, built from the payslip and payroll-run
 * records the API returns (never from what a user typed) and drawn by the same
 * official-report renderer as every other PDF, so they carry the company
 * header and Arabic shaping.
 *
 * Port of backend/src/hr/payslip-pdf.ts (keep the two in step).
 */

export type { PdfLocale };

/** Money arrives from the API as a decimal string. */
type Amount = number | string;

type PayslipLineKind = 'EARNING' | 'DEDUCTION';
type PayslipLineSource = 'BASIC' | 'COMPONENT' | 'UNPAID_LEAVE' | 'ABSENCE' | 'MANUAL';

export interface PayslipLine {
  kind: PayslipLineKind;
  source: PayslipLineSource;
  label: string;
  amount: Amount;
}

export interface PayslipLike {
  employeeNo: string;
  fullName: string;
  jobTitle: string;
  departmentName: string | null;
  basicSalary: Amount;
  paidDays: number;
  unpaidDays: Amount;
  grossPay: Amount;
  totalDeductions: Amount;
  netPay: Amount;
  lines: PayslipLine[];
  run: { reference: string; year: number; month: number };
}

const TEXT = {
  ar: {
    payslip: 'قسيمة راتب',
    register: 'مسير الرواتب',
    gross: 'إجمالي المستحقات',
    deductions: 'إجمالي الاستقطاعات',
    net: 'صافي الراتب',
    paidDays: 'أيام مدفوعة',
    unpaidDays: 'أيام بدون أجر',
    headcount: 'عدد الموظفين',
    item: 'البند',
    type: 'النوع',
    amount: 'المبلغ',
    earning: 'استحقاق',
    deduction: 'استقطاع',
    no: 'م',
    employeeNo: 'رقم الموظف',
    name: 'الاسم',
    job: 'الوظيفة',
    basic: 'الأساسي',
    allowances: 'البدلات والإضافات',
    basicLine: 'الراتب الأساسي',
    unpaidLine: 'إجازة بدون أجر',
    absenceLine: 'غياب بدون إذن',
  },
  en: {
    payslip: 'Payslip',
    register: 'Payroll register',
    gross: 'Gross pay',
    deductions: 'Total deductions',
    net: 'Net pay',
    paidDays: 'Paid days',
    unpaidDays: 'Unpaid days',
    headcount: 'Employees',
    item: 'Item',
    type: 'Type',
    amount: 'Amount',
    earning: 'Earning',
    deduction: 'Deduction',
    no: '#',
    employeeNo: 'Employee no.',
    name: 'Name',
    job: 'Job title',
    basic: 'Basic',
    allowances: 'Allowances & additions',
    basicLine: 'Basic salary',
    unpaidLine: 'Unpaid leave',
    absenceLine: 'Unexcused absence',
  },
} as const;

const money = (v: Amount) =>
  Number(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function monthName(year: number, month: number, locale: PdfLocale) {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/** Calculated lines are labelled in English; translate the fixed ones. */
function lineLabel(line: PayslipLine, locale: PdfLocale) {
  if (locale === 'en') return line.label;
  const t = TEXT.ar;
  const days = /\(([\d.]+) days\)/.exec(line.label)?.[1];
  const suffix = days ? ` (${days} يوم)` : '';
  if (line.source === 'BASIC') return t.basicLine + suffix;
  if (line.source === 'UNPAID_LEAVE')
    return t.unpaidLine + suffix;
  if (line.source === 'ABSENCE') return t.absenceLine + suffix;
  return line.label;
}

export function payslipPdf(
  p: PayslipLike,
  locale: PdfLocale,
): OfficialReportPdfDto {
  const t = TEXT[locale];
  return {
    locale,
    title: `${t.payslip} — ${monthName(p.run.year, p.run.month, locale)}`,
    subtitle: [p.fullName, p.employeeNo, p.jobTitle, p.departmentName]
      .filter(Boolean)
      .join(' · '),
    summary: [
      { label: t.gross, value: money(p.grossPay) },
      { label: t.deductions, value: money(p.totalDeductions) },
      { label: t.net, value: money(p.netPay) },
      { label: t.paidDays, value: String(p.paidDays) },
      { label: t.unpaidDays, value: String(Number(p.unpaidDays)) },
    ],
    columns: [
      { key: 'item', label: t.item },
      { key: 'type', label: t.type },
      { key: 'amount', label: t.amount },
    ],
    rows: p.lines.map((l) => ({
      item: lineLabel(l, locale),
      type: l.kind === 'EARNING' ? t.earning : t.deduction,
      amount: money(l.amount),
    })),
  };
}

export interface PayrollRunLike {
  reference: string;
  year: number;
  month: number;
  totalGross: Amount;
  totalDeductions: Amount;
  totalNet: Amount;
  payslips: Omit<PayslipLike, 'run'>[];
}

export function registerPdf(
  run: PayrollRunLike,
  locale: PdfLocale,
): OfficialReportPdfDto {
  const t = TEXT[locale];
  return {
    locale,
    title: `${t.register} — ${monthName(run.year, run.month, locale)}`,
    subtitle: run.reference,
    summary: [
      { label: t.headcount, value: String(run.payslips.length) },
      { label: t.gross, value: money(run.totalGross) },
      { label: t.deductions, value: money(run.totalDeductions) },
      { label: t.net, value: money(run.totalNet) },
    ],
    columns: [
      { key: 'no', label: t.no },
      { key: 'employeeNo', label: t.employeeNo },
      { key: 'name', label: t.name },
      { key: 'job', label: t.job },
      { key: 'basic', label: t.basic },
      { key: 'allowances', label: t.allowances },
      { key: 'deductions', label: t.deductions },
      { key: 'net', label: t.net },
    ],
    rows: run.payslips.map((p, i) => {
      const basic = p.lines
        .filter((l) => l.source === 'BASIC')
        .reduce((s, l) => s + Number(l.amount), 0);
      return {
        no: String(i + 1),
        employeeNo: p.employeeNo,
        name: p.fullName,
        job: p.jobTitle,
        basic: money(basic),
        allowances: money(Number(p.grossPay) - basic),
        deductions: money(p.totalDeductions),
        net: money(p.netPay),
      };
    }),
  };
}
