import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AnyAuthenticated } from '../../permissions/require-permission.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import { RateLimit } from '../../rate-limit/rate-limit.decorator';
import { AuditBody } from '../../audit/audit-body.decorator';
import { PdfRendererService } from '../../pdf/pdf-renderer.service';
import { CompanyProfileService } from '../../pdf/company-profile.service';
import {
  asciiFilename,
  documentFilename,
  pdfResponse,
} from '../../pdf/pdf-response';
import { ReportCenterService } from './report-center.service';
import { ReportExportDto, ReportFiltersDto } from './report-center.dto';
import { toCsv, toPdfDocument } from './report-export';

/** What the audit log keeps of an export: which report, how, with what. */
export function summarizeExportBody(body: unknown) {
  const b = (body ?? {}) as Partial<ReportExportDto>;
  return {
    format: b.format,
    locale: b.locale,
    filters: b.filters,
    title: b.labels?.title,
  };
}

/**
 * The reports center. Its routes sit under /reports/center so that a generic
 * `/reports/:key` cannot shadow the older single-purpose report routes
 * (/reports/retreatments, /reports/revenue-and-expenses…), which other
 * modules register after this one.
 *
 * Access is per report (each has its own permission, checked in the
 * service), so the routes themselves are open to any signed-in user: the
 * catalogue lists only what the caller may run.
 */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports/center')
export class ReportCenterController {
  constructor(
    private readonly center: ReportCenterService,
    private readonly pdf: PdfRendererService,
    private readonly company: CompanyProfileService,
  ) {}

  @AnyAuthenticated()
  @Get()
  @ApiOperation({ summary: 'The reports the caller may run (§17)' })
  catalogue(@CurrentUser() user: JwtPayload) {
    return this.center.catalogue(user);
  }

  @AnyAuthenticated()
  @RateLimit(60, 60)
  @Get(':key')
  @ApiOperation({ summary: 'Run one report with filters (§17)' })
  run(
    @Param('key') key: string,
    @Query() filters: ReportFiltersDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.center.run(key, filters, user);
  }

  @AnyAuthenticated()
  @RateLimit(10, 60)
  @AuditBody(summarizeExportBody)
  @Post(':key/export')
  @ApiOperation({ summary: 'Export a report as CSV or PDF (§17)' })
  async export(
    @Param('key') key: string,
    @Body() dto: ReportExportDto,
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) response: Response,
  ) {
    // The data is the server's own run of the report, never the client's.
    const result = await this.center.run(
      key,
      { ...(dto.filters ?? {}), locale: dto.locale },
      user,
    );
    const name = `${key}-${result.window?.from ?? result.asOf ?? ''}-${result.window?.to ?? ''}`;
    if (dto.format === 'csv') {
      const csv = toCsv(result, dto.labels);
      const readable = documentFilename(name);
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Length', csv.length);
      response.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFilename(readable)}.csv"; filename*=UTF-8''${encodeURIComponent(readable)}.csv`,
      );
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      return new StreamableFile(csv);
    }
    const pdf = await this.pdf.render(
      toPdfDocument(result, dto.labels, dto.locale),
      { generatedBy: await this.company.userName(user?.sub) },
    );
    return pdfResponse(response, pdf, name);
  }
}
