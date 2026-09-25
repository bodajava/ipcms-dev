import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SeverityLevel } from '../../generated/prisma/enums';
import { PaginationDto } from '../common/dto/pagination.dto';

export class PortalVisitsQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ['upcoming', 'past'] })
  @IsIn(['upcoming', 'past'])
  @IsOptional()
  when?: 'upcoming' | 'past';
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
}

/** Customers can say how bad it is, but not declare an emergency. */
const PORTAL_SEVERITIES = [
  SeverityLevel.LOW,
  SeverityLevel.MEDIUM,
  SeverityLevel.HIGH,
] as const;

export class PortalComplaintDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(191) subject: string;
  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(4000)
  description: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional({ enum: PORTAL_SEVERITIES })
  @IsEnum(SeverityLevel)
  @IsIn(PORTAL_SEVERITIES)
  @IsOptional()
  severity?: SeverityLevel;
}
