import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  AdStatus,
  CampaignStatus,
  CustomerType,
  FacilityType,
  LeadLostReason,
  LeadSource,
  LeadStatus,
  MarketingActivityKind,
  MarketingChannel,
} from '../../generated/prisma/enums';
import { PaginationDto } from '../common/dto/pagination.dto';

// --- campaigns and ads ------------------------------------------------------

export class CreateCampaignDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) name: string;
  @ApiProperty({ enum: MarketingChannel })
  @IsEnum(MarketingChannel)
  channel: MarketingChannel;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(5000)
  @IsOptional()
  objective?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  targetAudience?: string;
  @ApiProperty() @IsDateString() startDate: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() endDate?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  budget?: number;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() ownerId?: string;
}

export class UpdateCampaignDto extends PartialType(CreateCampaignDto) {
  @ApiPropertyOptional({ enum: CampaignStatus })
  @IsEnum(CampaignStatus)
  @IsOptional()
  status?: CampaignStatus;
}

export class CampaignQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: CampaignStatus })
  @IsEnum(CampaignStatus)
  @IsOptional()
  status?: CampaignStatus;
  @ApiPropertyOptional({ enum: MarketingChannel })
  @IsEnum(MarketingChannel)
  @IsOptional()
  channel?: MarketingChannel;
}

export class CreateAdDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) name: string;
  @ApiPropertyOptional({ enum: MarketingChannel })
  @IsEnum(MarketingChannel)
  @IsOptional()
  channel?: MarketingChannel;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  placement?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  url?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(64)
  @IsOptional()
  trackingCode?: string;
  @ApiPropertyOptional({ enum: AdStatus })
  @IsEnum(AdStatus)
  @IsOptional()
  status?: AdStatus;
  @ApiPropertyOptional() @IsDateString() @IsOptional() startDate?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() endDate?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @IsOptional()
  impressions?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @IsOptional()
  clicks?: number;
}

export class UpdateAdDto extends PartialType(CreateAdDto) {}

// --- activities -------------------------------------------------------------

export class LogActivityDto {
  @ApiProperty({ enum: MarketingActivityKind })
  @IsEnum(MarketingActivityKind)
  kind: MarketingActivityKind;
  @ApiPropertyOptional() @IsDateString() @IsOptional() occurredAt?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(24 * 60)
  @IsOptional()
  durationMinutes?: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  location?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  latitude?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  longitude?: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  outcome?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(5000)
  @IsOptional()
  notes?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() campaignId?: string;
  // Lead activities only: when to chase next.
  @ApiPropertyOptional() @IsDateString() @IsOptional() nextFollowUpAt?: string;
}

export class ActivityQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsUUID() @IsOptional() userId?: string;
  @ApiPropertyOptional({ enum: MarketingActivityKind })
  @IsEnum(MarketingActivityKind)
  @IsOptional()
  kind?: MarketingActivityKind;
  @ApiPropertyOptional() @IsUUID() @IsOptional() campaignId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() from?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() to?: string;
}

// --- leads ------------------------------------------------------------------

export class CreateLeadDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) contactName: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  companyName?: string;
  @ApiProperty() @IsString() @MinLength(6) @MaxLength(40) phone: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  email?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  city?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  address?: string;
  @ApiPropertyOptional({ enum: CustomerType })
  @IsEnum(CustomerType)
  @IsOptional()
  customerType?: CustomerType;
  @ApiPropertyOptional({ enum: FacilityType })
  @IsEnum(FacilityType)
  @IsOptional()
  facilityType?: FacilityType;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(5000)
  @IsOptional()
  interest?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  estimatedValue?: number;
  @ApiProperty({ enum: LeadSource }) @IsEnum(LeadSource) source: LeadSource;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  referredBy?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() campaignId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() adId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() assignedToId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() nextFollowUpAt?: string;
}

/** Contact details and follow-up; the status has its own endpoint. */
export class UpdateLeadDto extends PartialType(CreateLeadDto) {}

export class LeadQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: LeadStatus })
  @IsEnum(LeadStatus)
  @IsOptional()
  status?: LeadStatus;
  @ApiPropertyOptional({ enum: LeadSource })
  @IsEnum(LeadSource)
  @IsOptional()
  source?: LeadSource;
  @ApiPropertyOptional() @IsUUID() @IsOptional() campaignId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() assignedToId?: string;
  @ApiPropertyOptional() @IsIn(['true', 'false']) @IsOptional() mine?: string;
  @ApiPropertyOptional({ enum: ['today', 'overdue'] })
  @IsIn(['today', 'overdue'])
  @IsOptional()
  due?: 'today' | 'overdue';
}

export class ChangeLeadStatusDto {
  @ApiProperty({ enum: LeadStatus }) @IsEnum(LeadStatus) status: LeadStatus;
  @ApiPropertyOptional({ enum: LeadLostReason })
  @IsEnum(LeadLostReason)
  @IsOptional()
  lostReason?: LeadLostReason;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  note?: string;
}

export class AssignLeadDto {
  @ApiProperty() @IsUUID() assignedToId: string;
}

export class ConvertCustomerDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) name: string;
  @ApiProperty({ enum: CustomerType }) @IsEnum(CustomerType) type: CustomerType;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  taxNumber?: string;
}

export class ConvertSiteDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) name: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(191) address: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) city: string;
  @ApiPropertyOptional({ enum: FacilityType })
  @IsEnum(FacilityType)
  @IsOptional()
  facilityType?: FacilityType;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

/** Either link an existing customer, or create one (and optionally a site). */
export class ConvertLeadDto {
  @ApiPropertyOptional() @IsUUID() @IsOptional() customerId?: string;
  @ApiPropertyOptional({ type: ConvertCustomerDto })
  @ValidateNested()
  @Type(() => ConvertCustomerDto)
  @IsOptional()
  customer?: ConvertCustomerDto;
  @ApiPropertyOptional({ type: ConvertSiteDto })
  @ValidateNested()
  @Type(() => ConvertSiteDto)
  @IsOptional()
  site?: ConvertSiteDto;
}

// --- KPIs and targets -------------------------------------------------------

export class KpiQueryDto {
  @ApiPropertyOptional() @IsDateString() @IsOptional() from?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() to?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() campaignId?: string;
  @ApiPropertyOptional({ enum: MarketingChannel })
  @IsEnum(MarketingChannel)
  @IsOptional()
  channel?: MarketingChannel;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export class TeamPerformanceQueryDto {
  @ApiPropertyOptional({ example: '2026-09' })
  @Matches(MONTH)
  @IsOptional()
  month?: string;
}

export class SetTargetDto {
  @ApiProperty() @IsUUID() userId: string;
  @ApiProperty({ example: '2026-09' }) @Matches(MONTH) month: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) leadsTarget: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) wonTarget: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) visitsTarget: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) revenueTarget: number;
}

export class DuplicateQueryDto {
  @ApiProperty() @IsString() @MinLength(4) @MaxLength(40) phone: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() excludeId?: string;
}
