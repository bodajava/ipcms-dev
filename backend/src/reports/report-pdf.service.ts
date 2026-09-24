/**
 * The renderer moved to src/pdf so invoices, quotes and contracts can share
 * it. These re-exports keep the old import path working.
 */
export { PdfRendererService as ReportPdfService } from '../pdf/pdf-renderer.service';
export {
  OfficialReportColumnDto,
  OfficialReportPdfDto,
  OfficialReportSectionDto,
  OfficialReportSummaryDto,
} from '../pdf/pdf.dto';
