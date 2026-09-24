import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { PdfLocaleQueryDto } from '../pdf/commercial-documents';
import { pdfResponse } from '../pdf/pdf-response';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  AcceptQuoteDto,
  CreateQuoteDto,
  QuoteListQueryDto,
  RejectQuoteDto,
  UpdateQuoteDto,
} from './quotes.dto';
import { QuotesService } from './quotes.service';

@ApiTags('quotes')
@ApiBearerAuth()
@Controller('quotes')
export class QuotesController {
  constructor(private readonly service: QuotesService) {}

  @RequirePermission('quotes.read')
  @Get()
  @ApiOperation({ summary: 'Quotes, searchable and filterable (§6)' })
  findAll(@Query() dto: QuoteListQueryDto) {
    return this.service.findAll(dto);
  }

  // Declared before :id so "stats" is not taken for an id.
  @RequirePermission('quotes.read')
  @Get('stats')
  @ApiOperation({ summary: 'Pipeline value, expiring quotes and conversion' })
  stats() {
    return this.service.stats();
  }

  @RequirePermission('quotes.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @RequirePermission('quotes.read')
  @RateLimit(30, 60)
  @Get(':id/pdf')
  @ApiOperation({ summary: 'The quotation as a bilingual PDF document (§6)' })
  async pdf(
    @Param('id') id: string,
    @Query() query: PdfLocaleQueryDto,
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, title } = await this.service.documentPdf(
      id,
      query.locale ?? 'ar',
      user,
    );
    return pdfResponse(res, buffer, title);
  }

  @RequirePermission('quotes.write')
  @Post()
  @ApiOperation({
    summary: 'Create a quote; totals are computed from its lines',
  })
  create(@Body() dto: CreateQuoteDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @RequirePermission('quotes.write')
  @Patch(':id')
  @ApiOperation({ summary: 'Edit a draft quote and re-price it' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateQuoteDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.update(id, dto, user);
  }

  @RequirePermission('quotes.write')
  @Patch(':id/send')
  send(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.send(id, user);
  }

  @RequirePermission('quotes.write')
  @Patch(':id/reject')
  reject(
    @Param('id') id: string,
    @Body() dto: RejectQuoteDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.reject(id, dto, user);
  }

  @RequirePermission('quotes.write')
  @Post(':id/accept')
  @ApiOperation({
    summary: 'Accept the quote and create the contract it becomes',
  })
  accept(
    @Param('id') id: string,
    @Body() dto: AcceptQuoteDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.accept(id, dto, user);
  }

  @RequirePermission('quotes.write')
  @Post(':id/revise')
  @ApiOperation({ summary: 'Cut a new draft revision from this quote' })
  revise(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.revise(id, user);
  }
}
