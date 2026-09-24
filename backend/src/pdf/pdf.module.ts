import { Module } from '@nestjs/common';
import { CompanyProfileService } from './company-profile.service';
import { PdfRendererService } from './pdf-renderer.service';

/**
 * The shared PDF renderer and letterhead. Imported by every module that
 * serves a document (reports, invoices, quotes); PrismaService is global.
 */
@Module({
  providers: [PdfRendererService, CompanyProfileService],
  exports: [PdfRendererService, CompanyProfileService],
})
export class PdfModule {}
