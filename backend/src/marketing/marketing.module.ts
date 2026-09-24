import { Module } from '@nestjs/common';
import { CampaignsService } from './campaigns.service';
import { LeadsService } from './leads.service';
import { MarketingKpiService } from './marketing-kpi.service';
import { MarketingController } from './marketing.controller';
import { LeadsController } from './leads.controller';

/**
 * Marketing staff and advertising tracking (نظام إدارة موظفي وتتبع التسويق
 * والإعلانات): campaigns and ads, the lead pipeline, marketer activity,
 * monthly targets and the KPIs (CPL, conversion, CPA, ROI).
 *
 * Split into files, like customers: it is too large for one. Spend is
 * recorded as ordinary MARKETING expenses (POST /expenses with a campaignId)
 * so it goes through the same approval and reaches the same ledger.
 */
@Module({
  controllers: [MarketingController, LeadsController],
  providers: [CampaignsService, LeadsService, MarketingKpiService],
})
export class MarketingModule {}
