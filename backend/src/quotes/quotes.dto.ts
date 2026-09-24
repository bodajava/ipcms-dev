import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../common/dto/pagination.dto';
import { ContractFrequency, QuoteStatus } from '../../generated/prisma/enums';

export class QuoteLineDto {
  @ApiProperty() @IsUUID() serviceTypeId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) unitPrice: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  quantity?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  areaSqm?: number;
  @ApiPropertyOptional({ description: 'Percent, 0–100' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  discountRate?: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  description?: string;
}

export class CreateQuoteDto {
  @ApiProperty() @IsUUID() customerId: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() inspectionId?: string;
  // The marketing lead this quote answers (already converted to customerId).
  @ApiPropertyOptional() @IsUUID() @IsOptional() leadId?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(200)
  @IsOptional()
  title?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() validUntil?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  taxRate?: number;
  @ApiPropertyOptional({ description: 'Flat pre-tax discount on the quote' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  discountAmount?: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(10000)
  @IsOptional()
  terms?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(5000)
  @IsOptional()
  notes?: string;

  @ApiProperty({ type: [QuoteLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuoteLineDto)
  lines: QuoteLineDto[];
}

// The customer is what the quote is addressed to; a quote for someone else
// is a new quote.
export class UpdateQuoteDto extends PartialType(
  OmitType(CreateQuoteDto, ['customerId', 'leadId'] as const),
) {}

export class RejectQuoteDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  reason?: string;
}

export const QUOTE_SORTS = ['createdAt', 'validUntil', 'total'] as const;

export class QuoteListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: QuoteStatus })
  @IsEnum(QuoteStatus)
  @IsOptional()
  status?: QuoteStatus;
  @ApiPropertyOptional() @IsUUID() @IsOptional() customerId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional({ description: 'Created on or after' })
  @IsDateString()
  @IsOptional()
  from?: string;
  @ApiPropertyOptional({ description: 'Created on or before' })
  @IsDateString()
  @IsOptional()
  to?: string;
  @ApiPropertyOptional({
    description: 'Open quotes whose validity ends within N days',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  @IsOptional()
  expiringInDays?: number;
  @ApiPropertyOptional({ enum: QUOTE_SORTS })
  @IsIn(QUOTE_SORTS)
  @IsOptional()
  sort?: (typeof QUOTE_SORTS)[number];
  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsIn(['asc', 'desc'])
  @IsOptional()
  dir?: 'asc' | 'desc';
}

// Accepting a quote is what creates the contract (manual §20), so the terms
// the contract needs but the quote doesn't carry are supplied here.
export class AcceptQuoteDto {
  @ApiPropertyOptional({ description: "Defaults to the quote's own site" })
  @IsUUID()
  @IsOptional()
  siteId?: string;
  @ApiProperty({ enum: ContractFrequency })
  @IsEnum(ContractFrequency)
  frequency: ContractFrequency;
  @ApiProperty() @IsDateString() startDate: string;
  @ApiProperty() @IsDateString() endDate: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @IsOptional()
  visitsPerPeriod?: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(5000)
  @IsOptional()
  scope?: string;
}
