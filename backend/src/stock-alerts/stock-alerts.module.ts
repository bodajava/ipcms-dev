import {
  Body,
  Controller,
  Get,
  Global,
  Headers,
  HttpCode,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createHash, timingSafeEqual } from 'node:crypto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  AcknowledgeStockAlertDto,
  StockAlertQueryDto,
  StockAlertSettingsDto,
} from './stock-alerts.dto';
import { StockAlertsService } from './stock-alerts.service';

export { StockAlertsService } from './stock-alerts.service';
export * from './stock-alerts.dto';

/** Constant-time comparison that does not leak the secret's length. */
export function secretMatches(given: string | undefined, expected: string) {
  if (!given) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

@ApiTags('stock-alerts')
@ApiBearerAuth()
@Controller('stock-alerts')
export class StockAlertsController {
  constructor(private readonly service: StockAlertsService) {}

  @RequirePermission('stockAlerts.read')
  @Get()
  @ApiOperation({ summary: 'Stock alerts, most severe first (§11)' })
  list(@Query() dto: StockAlertQueryDto) {
    return this.service.list(dto);
  }

  @RequirePermission('stockAlerts.read')
  @Get('summary')
  summary() {
    return this.service.summary();
  }

  @RequirePermission('stockAlerts.read')
  @Get('settings')
  settings() {
    return this.service.settings();
  }

  @RequirePermission('stockAlerts.configure')
  @Patch('settings')
  @ApiOperation({ summary: 'Expiry warning window and digest hour' })
  updateSettings(@Body() dto: StockAlertSettingsDto) {
    return this.service.updateSettings(dto);
  }

  @RequirePermission('stockAlerts.acknowledge')
  @RateLimit(6, 60)
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Re-check every stock condition now' })
  refresh() {
    return this.service.refresh();
  }

  /**
   * For a cron job on hosts that have one (cPanel "Cron Jobs"):
   *   curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://api.example.com/stock-alerts/sweep
   * Absent CRON_SECRET the route does not exist.
   */
  @Public()
  @RateLimit(6, 60)
  @Post('sweep')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Hourly sweep for an external cron (x-cron-secret)',
  })
  sweep(@Headers('x-cron-secret') secret?: string) {
    const expected = process.env.CRON_SECRET;
    if (!expected) throw new NotFoundException();
    if (!secretMatches(secret, expected)) throw new UnauthorizedException();
    return this.service.sweep();
  }

  /**
   * The same sweep for Vercel Cron (backend/vercel.json "crons"), which can
   * only send a GET and authenticates with `Authorization: Bearer $CRON_SECRET`.
   */
  @Public()
  @RateLimit(6, 60)
  @Get('sweep')
  @ApiOperation({
    summary: 'Sweep for Vercel Cron (Authorization: Bearer CRON_SECRET)',
  })
  cronSweep(@Headers('authorization') authorization?: string) {
    const expected = process.env.CRON_SECRET;
    if (!expected) throw new NotFoundException();
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : undefined;
    if (!secretMatches(token, expected)) throw new UnauthorizedException();
    return this.service.sweep();
  }

  @RequirePermission('stockAlerts.acknowledge')
  @Patch(':id/acknowledge')
  acknowledge(
    @Param('id') id: string,
    @Body() dto: AcknowledgeStockAlertDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.acknowledge(id, dto, user);
  }
}

// Global so the modules that move stock can refresh alerts after they commit.
@Global()
@Module({
  controllers: [StockAlertsController],
  providers: [StockAlertsService],
  exports: [StockAlertsService],
})
export class StockAlertsModule {}
