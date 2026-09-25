import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';
import { GROUP_BYS } from './report-window';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A flat string map with bounded keys and values, for the column, summary
 * and enum labels an export carries. Keeps a client from posting megabytes
 * of "labels" through the export endpoint.
 */
function IsLabelMap(depth: 1 | 2, options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isLabelMap',
      target: object.constructor,
      propertyName,
      options: {
        message: `${propertyName} must be a map of short labels`,
        ...options,
      },
      validator: {
        validate(value: unknown) {
          const flat = (v: unknown, max: number) =>
            typeof v === 'object' &&
            v !== null &&
            !Array.isArray(v) &&
            Object.keys(v).length <= max &&
            Object.entries(v).every(
              ([k, s]) =>
                k.length <= 80 && typeof s === 'string' && s.length <= 120,
            );
          if (value === undefined) return true;
          if (depth === 1) return flat(value, 60);
          return (
            typeof value === 'object' &&
            value !== null &&
            Object.keys(value).length <= 12 &&
            Object.entries(value).every(
              ([k, v]) => k.length <= 80 && flat(v, 60),
            )
          );
        },
      },
    });
}

export class ReportFiltersDto {
  @ApiPropertyOptional({ example: '2026-09-01' })
  @Matches(DAY)
  @IsOptional()
  from?: string;
  @ApiPropertyOptional({ example: '2026-09-30' })
  @Matches(DAY)
  @IsOptional()
  to?: string;
  @ApiPropertyOptional({ enum: GROUP_BYS })
  @IsIn(GROUP_BYS)
  @IsOptional()
  groupBy?: string;
  @ApiPropertyOptional() @Matches(DAY) @IsOptional() asOf?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() customerId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() technicianId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() pestTypeId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() warehouseId?: string;
  @ApiPropertyOptional({ enum: ['ar', 'en'] })
  @IsIn(['ar', 'en'])
  @IsOptional()
  locale?: 'ar' | 'en';
}

export class ReportExportLabelsDto {
  @ApiProperty() @IsString() @MaxLength(180) title: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  subtitle?: string;
  @ApiPropertyOptional() @IsObject() @IsLabelMap(1) columns: Record<
    string,
    string
  >;
  @ApiPropertyOptional()
  @IsObject()
  @IsLabelMap(1)
  @IsOptional()
  summary?: Record<string, string>;
  @ApiPropertyOptional()
  @IsObject()
  @IsLabelMap(2)
  @IsOptional()
  enums?: Record<string, Record<string, string>>;
  /** The chart's series names, for the PDF chart's title and breakdown. */
  @ApiPropertyOptional()
  @IsObject()
  @IsLabelMap(1)
  @IsOptional()
  series?: Record<string, string>;
}

export class ReportExportDto {
  @ApiProperty({ enum: ['csv', 'pdf'] }) @IsIn(['csv', 'pdf']) format:
    'csv' | 'pdf';
  @ApiProperty({ enum: ['ar', 'en'] }) @IsIn(['ar', 'en']) locale: 'ar' | 'en';
  @ApiPropertyOptional({ type: ReportFiltersDto })
  @ValidateNested()
  @Type(() => ReportFiltersDto)
  @IsOptional()
  filters?: ReportFiltersDto;
  @ApiProperty({ type: ReportExportLabelsDto })
  @ValidateNested()
  @Type(() => ReportExportLabelsDto)
  labels: ReportExportLabelsDto;
}
