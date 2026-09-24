import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../common/dto/pagination.dto';
import { StockAlertKind, StockAlertStatus } from '../../generated/prisma/enums';

export class StockAlertQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: StockAlertStatus })
  @IsEnum(StockAlertStatus)
  @IsOptional()
  status?: StockAlertStatus;
  @ApiPropertyOptional({ enum: StockAlertKind })
  @IsEnum(StockAlertKind)
  @IsOptional()
  kind?: StockAlertKind;
  @ApiPropertyOptional() @IsUUID() @IsOptional() warehouseId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() productId?: string;
}

export class AcknowledgeStockAlertDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  note?: string;
}

export class StockAlertSettingsDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 365 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  @IsOptional()
  expiryWarningDays?: number;
  @ApiPropertyOptional({
    description: 'Local hour 0-23 for the daily digest; null turns it off',
    nullable: true,
  })
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  stockDigestHour?: number | null;
}

export class ProductLevelDto {
  @ApiPropertyOptional() @IsUUID() warehouseId: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  reorderLevel: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  targetLevel?: number | null;
}

export class PutProductLevelsDto {
  @ApiPropertyOptional({ type: [ProductLevelDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ProductLevelDto)
  levels: ProductLevelDto[];
}
