/**
 * Entry point of the in-browser PDF renderer.
 *
 * The Node API draws every PDF itself (pdfkit). A PHP-only host has no PDF
 * engine, so there the API answers the same PDF routes with `?format=json`:
 * the data its Node twin would have handed to the document builder, as an
 * `ApiPdfSource`. This module turns that into the same document, with the same
 * layout code, in the browser, and returns a Blob exactly like the API's PDF
 * response would have been (see `downloadDocumentPdf` and friends in lib/api.ts).
 *
 * Always loaded with a dynamic import(): it pulls in PDFKit's browser build.
 */
import { invoiceDocument, quoteDocument, type InvoiceForPdf, type QuoteForPdf } from './commercial-documents';
import { renderDeviceLabels, type LabelDevice } from './device-labels';
import { loadPdfFonts } from './pdf-fonts';
import { registerPdf, payslipPdf, type PayrollRunLike, type PayslipLike } from './payslip-pdf';
import { renderOfficialReport, type PdfEnv } from './pdf-renderer';
import { loadPdfKit } from './pdfkit-loader';
import {
  signaturesFromWire,
  type CompanyProfile,
  type OfficialReportPdfDto,
  type PdfLocale,
  type WireSignature,
} from './pdf-types';

/** The JSON a PDF route returns instead of bytes when asked for `?format=json`. */
export interface ApiPdfSource {
  kind: 'quote' | 'invoice' | 'report' | 'payslip' | 'register' | 'labels';
  locale: PdfLocale;
  /** The letterhead (company profile). */
  profile: CompanyProfile;
  /** Who is generating it, for the footer; null when the Node twin prints none. */
  generatedBy?: string | null;
  /** Signatures captured on the record, images as data URLs. */
  signatures?: WireSignature[];
  /** The record the document is built from (shape depends on `kind`). */
  data?: unknown;
}

async function environment(): Promise<PdfEnv> {
  const [PDFDocument, fonts] = await Promise.all([loadPdfKit(), loadPdfFonts()]);
  return { PDFDocument, fonts };
}

function render(source: ApiPdfSource, dto: OfficialReportPdfDto) {
  return environment().then((env) =>
    renderOfficialReport(env, dto, source.profile, {
      generatedBy: source.generatedBy ?? null,
      signatures: signaturesFromWire(source.signatures),
    }),
  );
}

const asLocale = (value: unknown): PdfLocale => (value === 'en' ? 'en' : 'ar');

/** Renders whatever document an API `?format=json` answer describes. */
export async function renderFromApiSource(
  source: ApiPdfSource,
  /** The client's own report payload: `/reports/pdf` does not echo it back. */
  report?: OfficialReportPdfDto,
): Promise<Blob> {
  const locale = asLocale(source.locale);
  const opts = { currency: source.profile.currency, timeZone: source.profile.timezone };
  switch (source.kind) {
    case 'quote':
      return render(source, quoteDocument(source.data as QuoteForPdf, locale, opts));
    case 'invoice':
      return render(source, invoiceDocument(source.data as InvoiceForPdf, locale, opts));
    case 'payslip':
      return render(source, payslipPdf(source.data as PayslipLike, locale));
    case 'register':
      return render(source, registerPdf(source.data as PayrollRunLike, locale));
    case 'report':
      if (!report) throw new Error('A report PDF needs its payload');
      return render(source, report);
    case 'labels': {
      const labels = source.data as {
        siteName: string;
        customerName: string;
        devices: LabelDevice[];
      };
      const env = await environment();
      return renderDeviceLabels(env, {
        locale,
        siteName: labels.siteName,
        customerName: labels.customerName,
        companyName: locale === 'ar' ? source.profile.nameAr : source.profile.nameEn,
        devices: labels.devices,
      });
    }
    default:
      throw new Error(`Unknown PDF source: ${String((source as { kind?: unknown }).kind)}`);
  }
}
