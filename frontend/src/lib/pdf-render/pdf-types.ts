/**
 * The shapes the in-browser PDF renderer works with. They mirror the Nest
 * DTOs in backend/src/pdf/pdf.dto.ts (without the decorators): the renderer is
 * the same layout code, fed the same data, only run in the browser when the API
 * host (PHP) cannot draw PDFs itself.
 */

export type PdfLocale = 'ar' | 'en';

export interface OfficialReportColumn {
  key: string;
  label: string;
  /** 'end' for numbers and money, so they line up. */
  align?: 'start' | 'end';
  /** Relative width; columns default to 1. */
  width?: number;
}

export interface OfficialReportSummary {
  label: string;
  value: string;
}

export interface OfficialReportSection {
  title: string;
  body: string;
}

export type PdfSignatureSubject = 'CONTRACT' | 'INSPECTION' | 'WORK_ORDER' | 'QUOTE';

export interface OfficialReportPdfDto {
  locale: PdfLocale;
  title: string;
  subtitle?: string;
  orientation?: 'auto' | 'portrait' | 'landscape';
  summary?: OfficialReportSummary[];
  columns: OfficialReportColumn[];
  rows: Record<string, unknown>[];
  totals?: OfficialReportSummary[];
  sections?: OfficialReportSection[];
  /** How many records the export holds, and how many matched in total. */
  recordCount?: number;
  truncatedFrom?: number;
  /** Signatures captured on this record; the API embeds them, never the client. */
  signaturesOf?: { subject: PdfSignatureSubject; subjectId: string };
}

/** A signature ready to draw: the image plus who signed and when. */
export interface PdfSignature {
  party: 'CUSTOMER' | 'COMPANY' | 'INSPECTOR' | 'TECHNICIAN';
  signerName: string;
  signerTitle?: string | null;
  signedAt: Date;
  method?: 'PEN' | 'TOUCH' | 'MOUSE' | null;
  /** A `data:image/png;base64,…` URL (or an ArrayBuffer), or null when the file is gone. */
  image: string | ArrayBuffer | null;
}

export interface PdfRenderContext {
  generatedBy?: string | null;
  signatures?: PdfSignature[];
}

/** The letterhead (what the API's CompanyProfile holds). */
export interface CompanyProfile {
  nameAr: string;
  nameEn: string;
  taxNumber: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  currency: string;
  timezone: string;
}

/** What `?format=json` signatures look like on the wire (dates are ISO strings). */
export interface WireSignature {
  party: PdfSignature['party'];
  signerName: string;
  signerTitle?: string | null;
  signedAt: string;
  method?: PdfSignature['method'];
  image: string | null;
}

export function signaturesFromWire(list: WireSignature[] | null | undefined): PdfSignature[] {
  return (list ?? []).map((s) => ({ ...s, signedAt: new Date(s.signedAt) }));
}
