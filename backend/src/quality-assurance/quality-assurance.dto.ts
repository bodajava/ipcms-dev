import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  ChecklistResult,
  CorrectiveActionKind,
  CorrectiveActionStatus,
  NonConformanceSource,
  NonConformanceStatus,
  QualityAuditKind,
  QualityAuditStatus,
  RootCauseCategory,
  SeverityLevel,
} from '../../generated/prisma/enums';
import { PaginationDto } from '../common/dto/pagination.dto';

// --- audits -----------------------------------------------------------------

export class AuditQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: QualityAuditStatus })
  @IsEnum(QualityAuditStatus)
  @IsOptional()
  status?: QualityAuditStatus;
  @ApiPropertyOptional({ enum: QualityAuditKind })
  @IsEnum(QualityAuditKind)
  @IsOptional()
  kind?: QualityAuditKind;
  @ApiPropertyOptional() @IsUUID() @IsOptional() auditorId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() auditeeId?: string;
  @ApiPropertyOptional() @IsIn(['true', 'false']) @IsOptional() mine?: string;
}

export class CreateAuditDto {
  @ApiProperty({ enum: QualityAuditKind })
  @IsEnum(QualityAuditKind)
  kind: QualityAuditKind;
  @ApiProperty() @IsUUID() templateId: string;
  @ApiProperty() @IsDateString() scheduledAt: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() workOrderId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() auditeeId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() auditorId?: string;
}

export class AuditAnswerDto {
  @ApiProperty() @IsUUID() itemId: string;
  @ApiProperty({ enum: ChecklistResult })
  @IsEnum(ChecklistResult)
  result: ChecklistResult;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(5000)
  @IsOptional()
  note?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @IsOptional()
  photoUrls?: string[];
  // Raise a non-conformance for a non-critical failure too. Critical
  // failures always raise one.
  @ApiPropertyOptional() @IsBoolean() @IsOptional() raiseNcr?: boolean;
}

export class SubmitAuditDto {
  @ApiProperty({ type: [AuditAnswerDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AuditAnswerDto)
  answers: AuditAnswerDto[];
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(10000)
  @IsOptional()
  summary?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  @IsOptional()
  customerRating?: number;
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsOptional()
  photoUrls?: string[];
}

export class ReasonDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(191) reason: string;
}

export class CandidatesQueryDto {
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  @IsOptional()
  days?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  @IsOptional()
  limit?: number;
}

// --- non-conformances --------------------------------------------------------

export class NcrQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: NonConformanceStatus })
  @IsEnum(NonConformanceStatus)
  @IsOptional()
  status?: NonConformanceStatus;
  @ApiPropertyOptional({ enum: NonConformanceSource })
  @IsEnum(NonConformanceSource)
  @IsOptional()
  source?: NonConformanceSource;
  @ApiPropertyOptional({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  @IsOptional()
  severity?: SeverityLevel;
  @ApiPropertyOptional() @IsUUID() @IsOptional() ownerId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional()
  @IsIn(['true', 'false'])
  @IsOptional()
  overdue?: string;
  // Open means not closed or cancelled.
  @ApiPropertyOptional() @IsIn(['true', 'false']) @IsOptional() open?: string;
}

export class CreateNcrDto {
  @ApiProperty({ enum: NonConformanceSource })
  @IsEnum(NonConformanceSource)
  source: NonConformanceSource;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(191) title: string;
  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(10000)
  description: string;
  @ApiPropertyOptional({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  @IsOptional()
  severity?: SeverityLevel;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() workOrderId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() complaintId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() incidentId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() ownerId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() dueDate?: string;
}

export class UpdateNcrDto {
  @ApiPropertyOptional() @IsUUID() @IsOptional() ownerId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() dueDate?: string;
  @ApiPropertyOptional({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  @IsOptional()
  severity?: SeverityLevel;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(10000)
  @IsOptional()
  rootCause?: string;
  @ApiPropertyOptional({ enum: RootCauseCategory })
  @IsEnum(RootCauseCategory)
  @IsOptional()
  rootCauseCategory?: RootCauseCategory;
}

export class CloseNcrDto {
  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(10000)
  closureNote: string;
}

// --- corrective actions (CAPA) ----------------------------------------------

export class CreateActionDto {
  @ApiProperty({ enum: CorrectiveActionKind })
  @IsEnum(CorrectiveActionKind)
  kind: CorrectiveActionKind;
  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(10000)
  description: string;
  @ApiProperty() @IsUUID() ownerId: string;
  @ApiProperty() @IsDateString() dueDate: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() retreatmentVisitId?: string;
}

export class UpdateActionDto {
  @ApiPropertyOptional() @IsUUID() @IsOptional() ownerId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() dueDate?: string;
  @ApiPropertyOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(10000)
  @IsOptional()
  description?: string;
}

export class CompleteActionDto {
  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(10000)
  completionNote: string;
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @IsOptional()
  evidenceUrls?: string[];
}

export class VerifyActionDto {
  @ApiProperty() @IsBoolean() accepted: boolean;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(10000) note: string;
}

export class ActionQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: CorrectiveActionStatus })
  @IsEnum(CorrectiveActionStatus)
  @IsOptional()
  status?: CorrectiveActionStatus;
  @ApiPropertyOptional() @IsIn(['true', 'false']) @IsOptional() mine?: string;
  @ApiPropertyOptional()
  @IsIn(['true', 'false'])
  @IsOptional()
  overdue?: string;
  // Open means not verified or cancelled.
  @ApiPropertyOptional() @IsIn(['true', 'false']) @IsOptional() open?: string;
}

export class KpiQueryDto {
  @ApiPropertyOptional() @IsDateString() @IsOptional() from?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() to?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}
