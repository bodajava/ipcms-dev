import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/** Bars a PDF chart holds; a longer series keeps its latest points. */
export const MAX_CHART_POINTS = 36;

/**
 * The generic "official document" every PDF in the system is drawn from: a
 * letterhead, a title, a grid of summary facts, an optional table, totals,
 * free-text sections and signatures. List exports send a table; single-record
 * documents send summary + sections.
 */

export class OfficialReportColumnDto {
  @IsString() @MaxLength(80) key: string;
  @IsString() @MaxLength(120) label: string;
  /** 'end' for numbers and money, so they line up. */
  @IsIn(['start', 'end']) @IsOptional() align?: 'start' | 'end';
  /** Relative width; columns default to 1. */
  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  @Max(6)
  @IsOptional()
  width?: number;
}

export class OfficialReportSummaryDto {
  @IsString() @MaxLength(120) label: string;
  @IsString() @MaxLength(500) value: string;
}

export class OfficialReportSectionDto {
  @IsString() @MaxLength(120) title: string;
  // Long enough for a contract's full terms: sections flow over pages and are
  // never truncated, unlike table cells.
  @IsString() @MaxLength(20_000) body: string;
}

export class OfficialReportChartPointDto {
  @IsString() @MaxLength(80) label: string;
  @Type(() => Number) @IsNumber() value: number;
  /** The value as the reader should see it (formatted, with a breakdown). */
  @IsString() @MaxLength(120) @IsOptional() display?: string;
}

/** A horizontal bar chart drawn above the table (one bar per point). */
export class OfficialReportChartDto {
  @IsString() @MaxLength(120) @IsOptional() title?: string;
  @IsArray()
  @ArrayMaxSize(MAX_CHART_POINTS)
  @ValidateNested({ each: true })
  @Type(() => OfficialReportChartPointDto)
  points: OfficialReportChartPointDto[];
}

export const SIGNATURE_SUBJECTS = [
  'CONTRACT',
  'INSPECTION',
  'WORK_ORDER',
] as const;
export type PdfSignatureSubject = (typeof SIGNATURE_SUBJECTS)[number];

export class PdfSignaturesOfDto {
  @IsIn(SIGNATURE_SUBJECTS) subject: PdfSignatureSubject;
  @IsUUID() subjectId: string;
}

export class OfficialReportPdfDto {
  @IsIn(['ar', 'en']) locale: 'ar' | 'en';
  @IsString() @MaxLength(180) title: string;
  @IsString() @MaxLength(500) @IsOptional() subtitle?: string;

  @IsIn(['auto', 'portrait', 'landscape'])
  @IsOptional()
  orientation?: 'auto' | 'portrait' | 'landscape';

  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => OfficialReportSummaryDto)
  @IsOptional()
  summary?: OfficialReportSummaryDto[];

  // A document with only summary and sections has no table.
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => OfficialReportColumnDto)
  columns: OfficialReportColumnDto[];

  @IsArray()
  @ArrayMaxSize(2000)
  @IsObject({ each: true })
  rows: Record<string, unknown>[];

  @ValidateNested()
  @Type(() => OfficialReportChartDto)
  @IsOptional()
  chart?: OfficialReportChartDto;

  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => OfficialReportSummaryDto)
  @IsOptional()
  totals?: OfficialReportSummaryDto[];

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => OfficialReportSectionDto)
  @IsOptional()
  sections?: OfficialReportSectionDto[];

  /** How many records the export holds, and how many matched in total. */
  @Type(() => Number) @IsInt() @Min(0) @IsOptional() recordCount?: number;
  @Type(() => Number) @IsInt() @Min(0) @IsOptional() truncatedFrom?: number;

  /**
   * Embed the signatures captured on this record. They are read server-side
   * (after a permission check), never sent by the client as images.
   */
  @ValidateNested()
  @Type(() => PdfSignaturesOfDto)
  @IsOptional()
  signaturesOf?: PdfSignaturesOfDto;
}

/** A signature ready to draw: the image bytes plus who signed and when. */
export interface PdfSignature {
  party: 'CUSTOMER' | 'COMPANY' | 'INSPECTOR' | 'TECHNICIAN';
  signerName: string;
  signerTitle?: string | null;
  signedAt: Date;
  method?: 'PEN' | 'TOUCH' | 'MOUSE' | null;
  image: Buffer | null;
}

export interface PdfRenderContext {
  generatedBy?: string | null;
  signatures?: PdfSignature[];
}
