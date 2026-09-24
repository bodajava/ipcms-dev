import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { Prisma } from '../../generated/prisma/client';
import {
  PayslipLineKind,
  PayslipLineSource,
} from '../../generated/prisma/enums';
import type { OfficialReportPdfDto } from '../reports/report-pdf.service';

/**
 * Payslip and payroll-register PDFs, built from the database — never from
 * what a browser sends — and drawn by the same official-report renderer as
 * every other PDF, so they carry the company header and Arabic shaping.
 */

export type PdfLocale = 'ar' | 'en';

type Amount = Prisma.Decimal | number | string;

interface Line {
  kind: PayslipLineKind;
  source: PayslipLineSource;
  label: string;
  amount: Amount;
}

interface PayslipLike {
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
  lines: Line[];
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
function lineLabel(line: Line, locale: PdfLocale) {
  if (locale === 'en') return line.label;
  const t = TEXT.ar;
  const days = /\(([\d.]+) days\)/.exec(line.label)?.[1];
  const suffix = days ? ` (${days} يوم)` : '';
  if (line.source === PayslipLineSource.BASIC) return t.basicLine + suffix;
  if (line.source === PayslipLineSource.UNPAID_LEAVE)
    return t.unpaidLine + suffix;
  if (line.source === PayslipLineSource.ABSENCE) return t.absenceLine + suffix;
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
      type: l.kind === PayslipLineKind.EARNING ? t.earning : t.deduction,
      amount: money(l.amount),
    })),
  };
}

export function registerPdf(
  run: {
    reference: string;
    year: number;
    month: number;
    totalGross: Amount;
    totalDeductions: Amount;
    totalNet: Amount;
    payslips: Omit<PayslipLike, 'run'>[];
  },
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
        .filter((l) => l.source === PayslipLineSource.BASIC)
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

/** Same headers as POST /reports/pdf, so browsers save it the same way. */
export function sendPdf(response: Response, pdf: Buffer, name: string) {
  const filename =
    name
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || 'document';
  response.setHeader('Content-Type', 'application/pdf');
  response.setHeader('Content-Length', pdf.length);
  response.setHeader(
    'Content-Disposition',
    `attachment; filename="${filename}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}.pdf`,
  );
  // A StreamableFile, not the bare Buffer: on a GET the Buffer would be
  // serialised as JSON.
  return new StreamableFile(pdf);
}
