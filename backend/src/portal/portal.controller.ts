import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { CustomerOnly } from '../permissions/require-permission.decorator';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { PaginationDto } from '../common/dto/pagination.dto';
import { PdfRendererService } from '../pdf/pdf-renderer.service';
import { CompanyProfileService } from '../pdf/company-profile.service';
import {
  invoiceDocument,
  PdfLocaleQueryDto,
} from '../pdf/commercial-documents';
import { pdfResponse } from '../pdf/pdf-response';
import { PortalService } from './portal.service';
import { PortalComplaintDto, PortalVisitsQueryDto } from './portal.dto';
import { serviceReportDocument } from './portal-documents';

/**
 * The customer portal API. Every route is @CustomerOnly: a staff token is
 * refused here, and a customer token is refused everywhere else (see
 * PermissionsGuard). Scope is re-read from the database on every call.
 */
@ApiTags('portal')
@ApiBearerAuth()
@CustomerOnly()
@Controller('portal')
export class PortalController {
  constructor(
    private readonly portal: PortalService,
    private readonly pdf: PdfRendererService,
    private readonly company: CompanyProfileService,
  ) {}

  @Get('summary')
  @ApiOperation({ summary: 'The customer’s overview (portal)' })
  async summary(@CurrentUser() user: JwtPayload) {
    return this.portal.summary(await this.portal.scope(user));
  }

  @Get('sites')
  async sites(@CurrentUser() user: JwtPayload) {
    return this.portal.sites(await this.portal.scope(user));
  }

  @Get('contracts')
  async contracts(@CurrentUser() user: JwtPayload) {
    return this.portal.contracts(await this.portal.scope(user));
  }

  @Get('visits')
  async visits(
    @CurrentUser() user: JwtPayload,
    @Query() dto: PortalVisitsQueryDto,
  ) {
    return this.portal.visits(
      await this.portal.scope(user),
      dto,
      dto.when ?? 'upcoming',
      dto.siteId,
    );
  }

  @Get('service-reports/:workOrderId')
  async serviceReport(
    @CurrentUser() user: JwtPayload,
    @Param('workOrderId', ParseUUIDPipe) workOrderId: string,
  ) {
    return this.portal.serviceReport(
      await this.portal.scope(user),
      workOrderId,
    );
  }

  @RateLimit(30, 60)
  @Get('service-reports/:workOrderId/pdf')
  @ApiOperation({ summary: 'A service report as a PDF, built server-side' })
  async serviceReportPdf(
    @CurrentUser() user: JwtPayload,
    @Param('workOrderId', ParseUUIDPipe) workOrderId: string,
    @Query() query: PdfLocaleQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const report = await this.portal.serviceReport(
      await this.portal.scope(user),
      workOrderId,
    );
    const dto = serviceReportDocument(report, query.locale ?? 'ar');
    const buffer = await this.pdf.render(dto, {
      generatedBy: await this.company.userName(user.sub),
    });
    return pdfResponse(res, buffer, dto.title);
  }

  @Get('invoices')
  async invoices(
    @CurrentUser() user: JwtPayload,
    @Query() dto: PaginationDto,
    @Query('status') status?: string,
  ) {
    return this.portal.invoices(await this.portal.scope(user), dto, status);
  }

  @Get('invoices/:id')
  async invoice(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.portal.invoice(await this.portal.scope(user), id);
  }

  @RateLimit(30, 60)
  @Get('invoices/:id/pdf')
  @ApiOperation({ summary: 'An invoice as a PDF, built server-side' })
  async invoicePdf(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PdfLocaleQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const invoice = await this.portal.invoice(
      await this.portal.scope(user),
      id,
    );
    const profile = await this.company.get();
    const dto = invoiceDocument(invoice, query.locale ?? 'ar', {
      currency: profile.currency,
      timeZone: profile.timezone,
    });
    const buffer = await this.pdf.render(dto, {
      generatedBy: await this.company.userName(user.sub),
    });
    return pdfResponse(res, buffer, dto.title);
  }

  @Get('complaints')
  async complaints(
    @CurrentUser() user: JwtPayload,
    @Query() dto: PaginationDto,
  ) {
    return this.portal.complaints(await this.portal.scope(user), dto);
  }

  // Throttled per address: a portal is the easiest place to flood a queue.
  @RateLimit(10, 3600)
  @Post('complaints')
  @ApiOperation({ summary: 'Raise a complaint from the portal (§14)' })
  async raiseComplaint(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PortalComplaintDto,
  ) {
    return this.portal.raiseComplaint(await this.portal.scope(user), dto);
  }

  @Get('action-items')
  async actionItems(@CurrentUser() user: JwtPayload) {
    return this.portal.actionItems(await this.portal.scope(user));
  }
}
