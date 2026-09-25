import { Injectable, Optional } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import {
  CompanyProfileService,
  envCompanyProfile,
  type CompanyProfile,
} from './company-profile.service';
import { registerPdfFonts } from './pdf-fonts';
import { pdfLabels } from './pdf-labels';
import { PdfText, paragraphDirection } from './pdf-text';
import type {
  OfficialReportPdfDto,
  PdfRenderContext,
  PdfSignature,
} from './pdf.dto';

const INK = '#253B35';
const HEADING = '#173D35';
const MUTED = '#5B6C67';
const RULE = '#D9E5E1';
const BAND = '#12362F';

const MARGIN_X = 36;
const MARGIN_TOP = 104;
const MARGIN_BOTTOM = 54;

/**
 * The one PDF layout every document in the system uses (manual §17 "official
 * reports"): a letterhead band on every page, title, a grid of summary facts,
 * an optional table with weighted columns, a totals box, free-text sections
 * that flow across pages, signatures, and a footer with who generated it,
 * when, and the page count.
 *
 * All text goes through PdfText, which handles Arabic/Latin direction and the
 * font subsets. The service has no required dependencies (the company
 * profile is optional) so specs construct it directly.
 */
@Injectable()
export class PdfRendererService {
  constructor(@Optional() private readonly company?: CompanyProfileService) {}

  /** Backwards-compatible name used by the reports module and its spec. */
  create(dto: OfficialReportPdfDto, signatures: PdfSignature[] = []) {
    return this.render(dto, { signatures });
  }

  async render(
    dto: OfficialReportPdfDto,
    ctx: PdfRenderContext = {},
  ): Promise<Buffer> {
    const profile: CompanyProfile = this.company
      ? await this.company.get()
      : envCompanyProfile();
    const L = pdfLabels(dto.locale);
    const rtl = dto.locale === 'ar';
    const columns = dto.columns ?? [];
    const landscape =
      dto.orientation === 'landscape' ||
      ((dto.orientation ?? 'auto') === 'auto' && columns.length >= 6);

    const companyName = rtl ? profile.nameAr : profile.nameEn;
    const doc = new PDFDocument({
      size: 'A4',
      layout: landscape ? 'landscape' : 'portrait',
      margins: {
        top: MARGIN_TOP,
        bottom: MARGIN_BOTTOM,
        left: MARGIN_X,
        right: MARGIN_X,
      },
      bufferPages: true,
      info: {
        Title: dto.title,
        Author: companyName,
        Subject: dto.subtitle ?? dto.title,
        Creator: 'IPCMS',
      },
    });
    registerPdfFonts(doc);
    const text = new PdfText(doc, rtl ? 'rtl' : 'ltr');

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    const completed = new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const x0 = MARGIN_X;
    const width = doc.page.width - MARGIN_X * 2;
    const bottom = () => doc.page.height - MARGIN_BOTTOM;
    let y = MARGIN_TOP;
    /** Logical-to-physical: `start` offset from the inline start edge. */
    const ix = (start: number, w: number) =>
      rtl ? x0 + width - start - w : x0 + start;

    const registration = [
      profile.taxNumber ? `${L.taxNo}: ${profile.taxNumber}` : '',
      profile.phone ?? '',
      profile.email ?? '',
      [profile.address, profile.city].filter(Boolean).join(', '),
    ]
      .filter(Boolean)
      .join('  ·  ');

    const drawHeader = () => {
      doc.save();
      doc.rect(0, 0, doc.page.width, 76).fill(BAND);
      doc.restore();
      text.box(companyName, {
        x: x0,
        y: 20,
        width,
        weight: 700,
        size: 15,
        color: '#FFFFFF',
        maxLines: 1,
      });
      if (registration)
        text.box(registration, {
          x: x0,
          y: 48,
          width,
          size: 8,
          color: '#D8E7E2',
          maxLines: 1,
        });
    };
    doc.on('pageAdded', () => {
      drawHeader();
      y = MARGIN_TOP;
    });
    drawHeader();

    const ensure = (h: number) => {
      if (y + h > bottom()) doc.addPage();
    };

    // --- title ---------------------------------------------------------
    y += text.box(dto.title, {
      x: x0,
      y,
      width,
      weight: 700,
      size: 18,
      color: HEADING,
      maxLines: 2,
    });
    const subtitle = [
      dto.subtitle,
      dto.truncatedFrom && dto.recordCount !== undefined
        ? L.firstOf(dto.recordCount, dto.truncatedFrom)
        : dto.recordCount !== undefined && columns.length
          ? L.records(dto.recordCount)
          : undefined,
    ]
      .filter(Boolean)
      .join('  ·  ');
    if (subtitle) {
      y += 2;
      y += text.box(subtitle, {
        x: x0,
        y,
        width,
        size: 9,
        color: MUTED,
        maxLines: 3,
      });
    }
    y += 12;

    // --- summary -------------------------------------------------------
    if (dto.summary?.length) {
      const gap = 8;
      const perRow = landscape ? 4 : 3;
      const boxW = (width - gap * (perRow - 1)) / perRow;
      for (let i = 0; i < dto.summary.length; i += perRow) {
        const row = dto.summary.slice(i, i + perRow);
        const boxH = Math.max(
          46,
          ...row.map(
            (item) =>
              18 +
              text.heightOf(item.value, {
                width: boxW - 18,
                weight: 700,
                size: 11,
                maxLines: 3,
              }) +
              6,
          ),
        );
        ensure(boxH + gap);
        row.forEach((item, k) => {
          const bx = ix(k * (boxW + gap), boxW);
          doc.roundedRect(bx, y, boxW, boxH, 5).fillAndStroke('#F2F7F5', RULE);
          text.box(item.label, {
            x: bx + 9,
            y: y + 6,
            width: boxW - 18,
            size: 7.5,
            color: MUTED,
            maxLines: 1,
          });
          text.box(item.value, {
            x: bx + 9,
            y: y + 19,
            width: boxW - 18,
            weight: 700,
            size: 11,
            color: HEADING,
            maxLines: 3,
          });
        });
        y += boxH + gap;
      }
      y += 6;
    }

    // --- chart ---------------------------------------------------------
    // Horizontal bars, one per point, growing from the inline start edge
    // (the right in Arabic): label, bar, then the value as the reader
    // should see it.
    const points = (dto.chart?.points ?? []).filter((p) =>
      Number.isFinite(p.value),
    );
    if (points.length) {
      const rowH = 13;
      const labelW = width * 0.2;
      const displayW = width * 0.3;
      const gap = 6;
      const barMax = width - labelW - displayW - gap * 2;
      const max = Math.max(...points.map((p) => Math.abs(p.value)), 0);
      ensure((dto.chart?.title ? 16 : 0) + rowH * Math.min(points.length, 6));
      if (dto.chart?.title) {
        y += text.box(dto.chart.title, {
          x: x0,
          y,
          width,
          weight: 700,
          size: 9,
          color: HEADING,
          maxLines: 1,
        });
        y += 4;
      }
      for (const p of points) {
        ensure(rowH);
        text.box(p.label, {
          x: ix(0, labelW),
          y: y + 2,
          width: labelW,
          size: 7.5,
          color: MUTED,
          maxLines: 1,
        });
        // A zero draws no bar; anything else at least a visible sliver.
        const w =
          max > 0 && p.value !== 0
            ? Math.max(1.5, (Math.abs(p.value) / max) * barMax)
            : 0;
        doc.save();
        doc
          .rect(ix(labelW + gap, barMax), y + 3, barMax, rowH - 6)
          .fill('#EEF3F1');
        if (w)
          doc
            .rect(ix(labelW + gap, w), y + 3, w, rowH - 6)
            .fill(p.value < 0 ? '#B45309' : '#2F7D6A');
        doc.restore();
        text.box(p.display ?? String(p.value), {
          x: ix(labelW + gap * 2 + barMax, displayW),
          y: y + 2,
          width: displayW,
          size: 7.5,
          color: INK,
          maxLines: 1,
        });
        y += rowH;
      }
      y += 12;
    }

    // --- table ---------------------------------------------------------
    if (columns.length) {
      const weights = columns.map((c) => c.width ?? 1);
      const sum = weights.reduce((a, b) => a + b, 0);
      const widths = weights.map((w) => (w / sum) * width);
      const offsets = widths.map((_, i) =>
        widths.slice(0, i).reduce((a, b) => a + b, 0),
      );
      const pad = 5;
      const headSize = 8;
      const bodySize = columns.length > 8 ? 7 : 7.5;

      const headerHeight = Math.max(
        24,
        ...columns.map(
          (c, i) =>
            text.heightOf(c.label, {
              width: widths[i] - pad * 2,
              weight: 700,
              size: headSize,
              maxLines: 2,
            }) + 12,
        ),
      );
      const drawTableHeader = () => {
        ensure(headerHeight + 24);
        doc.rect(x0, y, width, headerHeight).fill('#E5EFEA');
        columns.forEach((c, i) => {
          text.box(c.label, {
            x: ix(offsets[i], widths[i]) + pad,
            y: y + 6,
            width: widths[i] - pad * 2,
            weight: 700,
            size: headSize,
            color: HEADING,
            maxLines: 2,
            align: c.align ?? 'start',
          });
        });
        y += headerHeight;
      };
      drawTableHeader();

      if (!dto.rows.length) {
        y += 14;
        text.box(L.noData, {
          x: x0,
          y,
          width,
          size: 10,
          color: '#667771',
          align: 'center',
        });
        y += 20;
      }
      dto.rows.forEach((row, rowIndex) => {
        const values = columns.map((c) => cellText(row[c.key]));
        const rowHeight = Math.max(
          22,
          ...values.map(
            (v, i) =>
              text.heightOf(v, {
                width: widths[i] - pad * 2,
                size: bodySize,
                maxLines: 4,
              }) + 10,
          ),
        );
        if (y + rowHeight > bottom()) {
          doc.addPage();
          drawTableHeader();
        }
        if (rowIndex % 2 === 1)
          doc.rect(x0, y, width, rowHeight).fill('#F8FAF9');
        doc
          .moveTo(x0, y + rowHeight)
          .lineTo(x0 + width, y + rowHeight)
          .lineWidth(0.35)
          .strokeColor(RULE)
          .stroke();
        values.forEach((v, i) => {
          text.box(v, {
            x: ix(offsets[i], widths[i]) + pad,
            y: y + 5,
            width: widths[i] - pad * 2,
            size: bodySize,
            color: INK,
            maxLines: 4,
            align: columns[i].align ?? 'start',
          });
        });
        y += rowHeight;
      });
      y += 10;
    }

    // --- totals --------------------------------------------------------
    if (dto.totals?.length) {
      const boxW = Math.min(280, width * 0.5);
      const lineH = 18;
      const h = dto.totals.length * lineH + 10;
      ensure(h);
      // At the inline end, under the amount columns.
      const bx = ix(width - boxW, boxW);
      doc.roundedRect(bx, y, boxW, h, 5).fillAndStroke('#F2F7F5', RULE);
      dto.totals.forEach((t, i) => {
        const last = i === dto.totals!.length - 1;
        const ty = y + 5 + i * lineH;
        const labelW = boxW * 0.55 - 10;
        const valueW = boxW * 0.45 - 10;
        text.box(t.label, {
          x: rtl ? bx + boxW - 10 - labelW : bx + 10,
          y: ty,
          width: labelW,
          size: 8.5,
          weight: last ? 700 : 400,
          color: MUTED,
          maxLines: 1,
        });
        text.box(t.value, {
          x: rtl ? bx + 10 : bx + boxW - 10 - valueW,
          y: ty,
          width: valueW,
          size: last ? 10 : 9,
          weight: 700,
          color: HEADING,
          maxLines: 1,
          align: 'end',
        });
      });
      y += h + 12;
    }

    // --- sections ------------------------------------------------------
    for (const section of dto.sections ?? []) {
      if (!section.body.trim()) continue;
      ensure(40);
      y += text.box(section.title, {
        x: x0,
        y,
        width,
        weight: 700,
        size: 11,
        color: HEADING,
        maxLines: 2,
      });
      doc
        .moveTo(x0, y + 1)
        .lineTo(x0 + width, y + 1)
        .lineWidth(0.4)
        .strokeColor(RULE)
        .stroke();
      y += 5;
      const size = 9;
      const lh = text.lineHeight(size);
      for (const paragraph of section.body.split('\n')) {
        const dir = paragraphDirection(paragraph, text.dir);
        for (const line of text.lines(paragraph, width, 400, size)) {
          ensure(lh);
          text.line(line, { x: x0, y, width, size, color: INK }, dir);
          y += lh;
        }
      }
      y += 10;
    }

    // --- signatures ----------------------------------------------------
    const signatures = ctx.signatures ?? [];
    if (signatures.length) {
      const fmt = dateTimeFormatter(profile.timezone);
      const perRow = 3;
      const gap = 10;
      const boxW = (width - gap * (perRow - 1)) / perRow;
      const boxH = 138;
      ensure(24 + boxH);
      y += text.box(L.signatures, {
        x: x0,
        y,
        width,
        weight: 700,
        size: 11,
        color: HEADING,
      });
      y += 4;
      for (let i = 0; i < signatures.length; i += perRow) {
        ensure(boxH + gap);
        signatures.slice(i, i + perRow).forEach((s, k) => {
          const bx = ix(k * (boxW + gap), boxW);
          doc.roundedRect(bx, y, boxW, boxH, 5).lineWidth(0.6).stroke(RULE);
          text.box(L.party[s.party], {
            x: bx + 8,
            y: y + 5,
            width: boxW - 16,
            size: 8,
            weight: 700,
            color: MUTED,
            maxLines: 1,
          });
          const imgY = y + 20;
          let drawn = false;
          if (s.image) {
            try {
              doc.image(s.image, bx + 8, imgY, {
                fit: [boxW - 16, 58],
                align: 'center',
                valign: 'center',
              });
              drawn = true;
            } catch {
              drawn = false;
            }
          }
          if (!drawn)
            text.box(L.imageUnavailable, {
              x: bx + 8,
              y: imgY + 22,
              width: boxW - 16,
              size: 8,
              color: '#8A9994',
              align: 'center',
            });
          doc
            .moveTo(bx + 8, imgY + 62)
            .lineTo(bx + boxW - 8, imgY + 62)
            .lineWidth(0.5)
            .strokeColor('#9FB3AD')
            .stroke();
          text.box([s.signerName, s.signerTitle].filter(Boolean).join(' · '), {
            x: bx + 8,
            y: imgY + 66,
            width: boxW - 16,
            size: 8.5,
            weight: 700,
            color: INK,
            maxLines: 2,
          });
          text.box(
            [
              `${L.signedAt}: ${fmt.format(s.signedAt)}`,
              s.method ? L.method[s.method] : '',
            ]
              .filter(Boolean)
              .join(' · '),
            {
              x: bx + 8,
              y: imgY + 96,
              width: boxW - 16,
              size: 7.5,
              color: MUTED,
              maxLines: 1,
            },
          );
        });
        y += boxH + gap;
      }
    }

    // --- footer on every page -------------------------------------------
    const pages = doc.bufferedPageRange();
    const generatedAt = dateTimeFormatter(profile.timezone).format(new Date());
    const leftNote = [
      `${L.generated}: ${generatedAt}`,
      ctx.generatedBy ? `${L.generatedBy}: ${ctx.generatedBy}` : '',
    ]
      .filter(Boolean)
      .join('  ·  ');
    for (let p = pages.start; p < pages.start + pages.count; p += 1) {
      doc.switchToPage(p);
      const fy = doc.page.height - 34;
      doc
        .moveTo(x0, fy - 6)
        .lineTo(x0 + width, fy - 6)
        .lineWidth(0.4)
        .strokeColor('#CBD8D4')
        .stroke();
      text.box(leftNote, {
        x: x0,
        y: fy,
        width: width * 0.75,
        size: 7,
        color: '#667771',
        maxLines: 1,
        ...(rtl ? { x: x0 + width * 0.25 } : {}),
      });
      text.box(`${L.page} ${p - pages.start + 1} / ${pages.count}`, {
        x: rtl ? x0 : x0 + width * 0.75,
        y: fy,
        width: width * 0.25,
        size: 7,
        color: '#667771',
        maxLines: 1,
        align: 'end',
      });
    }

    doc.end();
    return completed;
  }
}

export function cellText(value: unknown): string {
  if (value == null || value === '') return '—';
  if (typeof value === 'string') return value.slice(0, 2000);
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return JSON.stringify(value).slice(0, 2000);
}

function dateTimeFormatter(timeZone: string) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone,
    });
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
}
