import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../permissions/require-permission.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { CampaignsService } from './campaigns.service';
import { MarketingKpiService } from './marketing-kpi.service';
import {
  ActivityQueryDto,
  CampaignQueryDto,
  CreateAdDto,
  CreateCampaignDto,
  KpiQueryDto,
  LogActivityDto,
  SetTargetDto,
  TeamPerformanceQueryDto,
  UpdateAdDto,
  UpdateCampaignDto,
} from './marketing.dto';

@ApiTags('marketing')
@ApiBearerAuth()
@Controller('marketing')
export class MarketingController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly kpi: MarketingKpiService,
  ) {}

  @RequirePermission('marketing.view')
  @Get('campaigns')
  @ApiOperation({ summary: 'Campaigns with spend, leads and cost per lead' })
  list(@Query() dto: CampaignQueryDto) {
    return this.campaigns.list(dto);
  }

  @RequirePermission('marketing.view')
  @Get('campaigns/:id')
  findOne(@Param('id') id: string) {
    return this.campaigns.findOne(id);
  }

  @RequirePermission('marketing.view')
  @Get('campaigns/:id/performance')
  @ApiOperation({ summary: 'A campaign’s funnel, spend and ROI over its life' })
  performance(@Param('id') id: string) {
    return this.kpi.campaignPerformance(id);
  }

  @RequirePermission('marketing.manageCampaigns')
  @Post('campaigns')
  create(@Body() dto: CreateCampaignDto, @CurrentUser() user: JwtPayload) {
    return this.campaigns.create(dto, user);
  }

  @RequirePermission('marketing.manageCampaigns')
  @Patch('campaigns/:id')
  update(@Param('id') id: string, @Body() dto: UpdateCampaignDto) {
    return this.campaigns.update(id, dto);
  }

  @RequirePermission('marketing.manageCampaigns')
  @Post('campaigns/:id/ads')
  createAd(@Param('id') id: string, @Body() dto: CreateAdDto) {
    return this.campaigns.createAd(id, dto);
  }

  @RequirePermission('marketing.manageCampaigns')
  @Patch('ads/:id')
  @ApiOperation({ summary: 'Edit an ad, including its impressions and clicks' })
  updateAd(@Param('id') id: string, @Body() dto: UpdateAdDto) {
    return this.campaigns.updateAd(id, dto);
  }

  @RequirePermission('marketing.manageCampaigns')
  @Delete('ads/:id')
  deleteAd(@Param('id') id: string) {
    return this.campaigns.deleteAd(id);
  }

  @RequirePermission('marketing.view')
  @Get('activities')
  @ApiOperation({ summary: 'The marketing team’s activity log' })
  activities(@Query() dto: ActivityQueryDto) {
    return this.campaigns.activities(dto);
  }

  @RequirePermission('leads.write')
  @Post('activities')
  @ApiOperation({ summary: 'Log field work not tied to one lead' })
  logActivity(@Body() dto: LogActivityDto, @CurrentUser() user: JwtPayload) {
    return this.campaigns.logActivity(dto, user);
  }

  @RequirePermission('marketing.view')
  @Get('kpis')
  @ApiOperation({
    summary: 'Funnel, CPL, CPA and ROI for a window (default 90 days)',
  })
  kpis(@Query() dto: KpiQueryDto) {
    return this.kpi.kpis(dto);
  }

  @RequirePermission('marketing.view')
  @Get('team-performance')
  @ApiOperation({ summary: 'Target against actual per marketer for a month' })
  team(@Query() dto: TeamPerformanceQueryDto) {
    return this.kpi.teamPerformance(dto);
  }

  @RequirePermission('marketing.setTargets')
  @Put('targets')
  setTarget(@Body() dto: SetTargetDto, @CurrentUser() user: JwtPayload) {
    return this.kpi.setTarget(dto, user);
  }
}
