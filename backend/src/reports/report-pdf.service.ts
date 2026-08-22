import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';

const bundledRegularFont =
  require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff');
const bundledBoldFont =
  require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff');

export class OfficialReportColumnDto {
  @IsString() @MaxLength(80) key: string;
  @IsString() @MaxLength(120) label: string;
}

export class OfficialReportSummaryDto {
  @IsString() @MaxLength(120) label: string;
  @IsString() @MaxLength(500) value: string;
}

export class OfficialReportPdfDto {
  @IsIn(['ar', 'en']) locale: 'ar' | 'en';
  @IsString() @MaxLength(180) title: string;
  @IsString() @MaxLength(500) @IsOptional() subtitle?: string;

  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => OfficialReportSummaryDto)
  @IsOptional()
  summary?: OfficialReportSummaryDto[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => OfficialReportColumnDto)
  columns: OfficialReportColumnDto[];

  @IsArray()
  @ArrayMaxSize(2000)
  @IsObject({ each: true })
  rows: Record<string, unknown>[];
}

@Injectable()
export class ReportPdfService {
  async create(dto: OfficialReportPdfDto): Promise<Buffer> {
    const regularFont = this.findFont([
      process.env.REPORT_PDF_FONT,
      bundledRegularFont,
      '/usr/share/fonts/noto/NotoSansArabic-Regular.ttf',
      '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
      '/System/Library/Fonts/SFArabic.ttf',
    ]);
    if (!regularFont) {
      throw new ServiceUnavailableException(
        'PDF Unicode font is not installed',
      );
    }
    const boldFont = this.findFont([
      process.env.REPORT_PDF_BOLD_FONT,
      bundledBoldFont,
      '/usr/share/fonts/noto/NotoSansArabic-Bold.ttf',
      regularFont,
    ])!;
    const rtl = dto.locale === 'ar';
    const display = (value: string) =>
      rtl ? this.normalizeArabicNumerals(value) : value;
    const columns = rtl ? [...dto.columns].reverse() : dto.columns;
    const landscape = columns.length >= 6;
    const doc = new PDFDocument({
      size: 'A4',
      layout: landscape ? 'landscape' : 'portrait',
      margins: { top: 104, bottom: 54, left: 36, right: 36 },
      bufferPages: true,
      info: {
        Title: dto.title,
        Author: this.companyName(dto.locale),
        Subject: dto.subtitle ?? dto.title,
        Creator: 'Pest Control Operations System',
      },
    });
    doc.registerFont('ReportRegular', regularFont);
    doc.registerFont('ReportBold', boldFont);

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    const completed = new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const pageWidth = doc.page.width;
    const contentWidth =
      pageWidth - doc.page.margins.left - doc.page.margins.right;
    const startX = doc.page.margins.left;
    const bottom = () => doc.page.height - doc.page.margins.bottom;
    const textOptions: PDFKit.Mixins.TextOptions = {
      features: ['rtla', 'calt', 'liga'],
    };

    const drawHeader = () => {
      const headerHeight = 76;
      doc.save();
      doc.rect(0, 0, doc.page.width, headerHeight).fill('#12362F');
      doc.font('ReportBold').fontSize(15).fillColor('#FFFFFF');
      doc.text(display(this.companyName(dto.locale)), startX, 19, {
        width: contentWidth,
        align: rtl ? 'right' : 'left',
        ...textOptions,
      });
      const registration = this.registrationLine(dto.locale);
      if (registration) {
        doc.font('ReportRegular').fontSize(8).fillColor('#D8E7E2');
        doc.text(display(registration), startX, 47, {
          width: contentWidth,
          align: rtl ? 'right' : 'left',
          ...textOptions,
        });
      }
      doc.restore();
    };
    doc.on('pageAdded', drawHeader);
    drawHeader();

    doc.font('ReportBold').fontSize(20).fillColor('#173D35');
    doc.text(display(dto.title), startX, 104, {
      width: contentWidth,
      align: rtl ? 'right' : 'left',
      ...textOptions,
    });
    if (dto.subtitle) {
      doc.moveDown(0.35).font('ReportRegular').fontSize(9).fillColor('#53645F');
      doc.text(display(dto.subtitle), {
        width: contentWidth,
        align: rtl ? 'right' : 'left',
        ...textOptions,
      });
    }
    doc.moveDown(0.8);

    if (dto.summary?.length) {
      const gap = 8;
      const summaryColumns = landscape ? 4 : 3;
      const boxWidth =
        (contentWidth - gap * (summaryColumns - 1)) / summaryColumns;
      const boxHeight = 54;
      const summaryStartY = doc.y;
      dto.summary.forEach((item, index) => {
        const position = index % summaryColumns;
        const row = Math.floor(index / summaryColumns);
        const visualPosition = rtl ? summaryColumns - position - 1 : position;
        const x = startX + visualPosition * (boxWidth + gap);
        const y = summaryStartY + row * (boxHeight + gap);
        doc
          .roundedRect(x, y, boxWidth, boxHeight, 5)
          .fillAndStroke('#F2F7F5', '#D9E5E1');
        doc
          .font('ReportRegular')
          .fontSize(8)
          .fillColor('#5B6C67')
          .text(display(item.label), x + 9, y + 8, {
            width: boxWidth - 18,
            align: rtl ? 'right' : 'left',
            ...textOptions,
          });
        doc
          .font('ReportBold')
          .fontSize(13)
          .fillColor('#173D35')
          .text(display(item.value), x + 9, y + 28, {
            width: boxWidth - 18,
            align: rtl ? 'right' : 'left',
            ...textOptions,
          });
      });
      doc.y =
        summaryStartY +
        Math.ceil(dto.summary.length / summaryColumns) * (boxHeight + gap) +
        6;
    }

    const columnWidth = contentWidth / columns.length;
    const drawTableHeader = () => {
      if (doc.y + 36 > bottom()) doc.addPage();
      const y = doc.y;
      doc.rect(startX, y, contentWidth, 30).fill('#E5EFEA');
      columns.forEach((column, index) => {
        doc.font('ReportBold').fontSize(8).fillColor('#173D35');
        doc.text(
          display(column.label),
          startX + index * columnWidth + 6,
          y + 9,
          {
            width: columnWidth - 12,
            height: 14,
            ellipsis: true,
            align: rtl ? 'right' : 'left',
            ...textOptions,
          },
        );
      });
      doc.y = y + 30;
    };

    drawTableHeader();
    if (dto.rows.length === 0) {
      doc.font('ReportRegular').fontSize(10).fillColor('#667771');
      doc.text(
        rtl ? 'لا توجد بيانات في هذا التقرير.' : 'No data in this report.',
        startX,
        doc.y + 18,
        { width: contentWidth, align: 'center', ...textOptions },
      );
    } else {
      dto.rows.forEach((row, rowIndex) => {
        const values = columns.map((column) =>
          display(this.value(row[column.key])),
        );
        doc.font('ReportRegular').fontSize(7.5);
        const rowHeight = Math.min(
          64,
          Math.max(
            32,
            ...values.map(
              (value) =>
                doc.heightOfString(value, {
                  width: columnWidth - 12,
                  ...textOptions,
                }) + 14,
            ),
          ),
        );
        if (doc.y + rowHeight > bottom()) {
          doc.addPage();
          doc.y = doc.page.margins.top;
          drawTableHeader();
        }
        const y = doc.y;
        if (rowIndex % 2 === 1)
          doc.rect(startX, y, contentWidth, rowHeight).fill('#F8FAF9');
        doc
          .moveTo(startX, y + rowHeight)
          .lineTo(startX + contentWidth, y + rowHeight)
          .lineWidth(0.35)
          .strokeColor('#D9E5E1')
          .stroke();
        values.forEach((value, index) => {
          doc.font('ReportRegular').fontSize(7.5).fillColor('#253B35');
          doc.text(value, startX + index * columnWidth + 6, y + 8, {
            width: columnWidth - 12,
            height: rowHeight - 12,
            ellipsis: true,
            align: rtl ? 'right' : 'left',
            ...textOptions,
          });
        });
        doc.y = y + rowHeight;
      });
    }

    const pages = doc.bufferedPageRange();
    const generatedLabel = rtl ? 'تاريخ الإصدار' : 'Generated';
    const pageLabel = rtl ? 'صفحة' : 'Page';
    const generatedAt = new Intl.DateTimeFormat(rtl ? 'en-CA' : 'en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: process.env.TZ ?? 'Asia/Riyadh',
    }).format(new Date());
    for (let page = pages.start; page < pages.start + pages.count; page += 1) {
      doc.switchToPage(page);
      const originalBottomMargin = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const y = doc.page.height - 32;
      doc
        .moveTo(startX, y - 8)
        .lineTo(startX + contentWidth, y - 8)
        .lineWidth(0.4)
        .strokeColor('#CBD8D4')
        .stroke();
      doc.font('ReportRegular').fontSize(7).fillColor('#667771');
      if (rtl) {
        const labelWidth = 76;
        doc.text(
          display(generatedLabel),
          startX + contentWidth - labelWidth,
          y,
          {
            width: labelWidth,
            align: 'right',
            lineBreak: false,
            ...textOptions,
          },
        );
        doc.text(generatedAt, startX + contentWidth / 2, y, {
          width: contentWidth / 2 - labelWidth - 8,
          align: 'right',
          lineBreak: false,
        });
      } else {
        doc.text(`${generatedLabel}: ${generatedAt}`, startX, y, {
          width: contentWidth / 2,
          align: 'left',
          lineBreak: false,
        });
      }
      doc.text(
        display(`${pageLabel} ${page - pages.start + 1} / ${pages.count}`),
        rtl ? startX : startX + contentWidth / 2,
        y,
        {
          width: contentWidth / 2,
          align: rtl ? 'left' : 'right',
          lineBreak: false,
          ...textOptions,
        },
      );
      doc.page.margins.bottom = originalBottomMargin;
    }

    doc.end();
    return completed;
  }

  private value(value: unknown) {
    if (value == null || value === '') return '—';
    if (typeof value === 'string') return value.slice(0, 2000);
    if (typeof value === 'number' || typeof value === 'boolean')
      return String(value);
    return JSON.stringify(value).slice(0, 2000);
  }

  private normalizeArabicNumerals(value: string) {
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    const eastern = '۰۱۲۳۴۵۶۷۸۹';
    const normalized = value
      .replace(/[٠-٩]/g, (digit) => String(arabic.indexOf(digit)))
      .replace(/[۰-۹]/g, (digit) => String(eastern.indexOf(digit)))
      .replace(/٫/g, '.')
      .replace(/٬/g, ',');
    // PDFKit correctly shapes Arabic letters, but its glyph run reverses
    // numeric tokens inside an Arabic sentence. Pre-reversing only those
    // mixed-direction tokens keeps dates, quantities and tax numbers legible;
    // standalone codes and numbers remain untouched.
    return /[\u0600-\u06ff]/.test(normalized)
      ? normalized.replace(/\d[\d.,:]*/g, (number) =>
          [...number].reverse().join(''),
        )
      : normalized;
  }

  private companyName(locale: 'ar' | 'en') {
    return locale === 'ar'
      ? (process.env.COMPANY_NAME_AR ?? 'شركة مكافحة الآفات')
      : (process.env.COMPANY_NAME_EN ?? 'Pest Control Company');
  }

  private registrationLine(locale: 'ar' | 'en') {
    const values = [
      process.env.COMPANY_TAX_NUMBER
        ? `${locale === 'ar' ? 'الرقم الضريبي' : 'Tax no.'}: ${process.env.COMPANY_TAX_NUMBER}`
        : '',
      process.env.COMPANY_PHONE ?? '',
      process.env.COMPANY_ADDRESS ?? '',
    ].filter(Boolean);
    return values.join('  ·  ');
  }

  private findFont(candidates: Array<string | undefined>) {
    return candidates.find((candidate): candidate is string =>
      Boolean(candidate && existsSync(candidate)),
    );
  }
}
