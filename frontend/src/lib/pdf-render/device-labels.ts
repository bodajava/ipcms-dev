// The QR encoder's core only: the package's browser entry also pulls in canvas
// and PNG writers this sheet never uses (the code is drawn as vector squares).
import QRCode from 'qrcode/lib/core/qrcode';
import { registerPdfFonts } from './pdf-fonts';
import { PdfText } from './pdf-text';
import { collectPdf } from './pdfkit-loader';
import type { PdfEnv } from './pdf-renderer';

/**
 * QR label sheet for monitoring devices: A4 with 3 × 8 labels of
 * 63.5 × 33.9 mm (Avery L7159 and compatible). Each label carries a QR that
 * encodes "IPCMS-DEV:<id>", the device code in bold, its type and where it is.
 *
 * The QR is drawn as vector squares from the module matrix, so it prints
 * sharp at any size and needs no image step.
 *
 * Port of backend/src/monitoring-devices/device-labels-pdf.ts, run in the
 * browser when the API host cannot draw PDFs (keep the two in step).
 */

export type MonitoringDeviceType =
  | 'RODENT_BAIT_STATION'
  | 'RODENT_TRAP'
  | 'INSECT_LIGHT_TRAP'
  | 'GLUE_BOARD'
  | 'PHEROMONE_TRAP'
  | 'OTHER';
export type DevicePlacement = 'INTERNAL' | 'EXTERNAL' | 'PERIMETER';

/** What a scanned label decodes to; the field scanner reads the same prefix. */
export const qrPayload = (deviceId: string) => `IPCMS-DEV:${deviceId}`;

const MM = 72 / 25.4;
const COLS = 3;
const ROWS = 8;
const LABEL_W = 63.5 * MM;
const LABEL_H = 33.9 * MM;
const PITCH_X = 66.0 * MM;
const MARGIN_TOP = 12.9 * MM;
const MARGIN_LEFT = 7.2 * MM;
const PAD = 2.5 * MM;

export const DEVICE_TYPE_LABELS: Record<
  'ar' | 'en',
  Record<MonitoringDeviceType, string>
> = {
  ar: {
    RODENT_BAIT_STATION: 'محطة طعوم قوارض',
    RODENT_TRAP: 'مصيدة قوارض',
    INSECT_LIGHT_TRAP: 'مصيدة ضوئية للحشرات',
    GLUE_BOARD: 'لوح لاصق',
    PHEROMONE_TRAP: 'مصيدة فرمونية',
    OTHER: 'جهاز مراقبة',
  },
  en: {
    RODENT_BAIT_STATION: 'Rodent bait station',
    RODENT_TRAP: 'Rodent trap',
    INSECT_LIGHT_TRAP: 'Insect light trap',
    GLUE_BOARD: 'Glue board',
    PHEROMONE_TRAP: 'Pheromone trap',
    OTHER: 'Monitoring device',
  },
};

export const PLACEMENT_LABELS: Record<
  'ar' | 'en',
  Record<DevicePlacement, string>
> = {
  ar: { INTERNAL: 'داخلي', EXTERNAL: 'خارجي', PERIMETER: 'السور الخارجي' },
  en: { INTERNAL: 'Internal', EXTERNAL: 'External', PERIMETER: 'Perimeter' },
};

export interface LabelDevice {
  id: string;
  code: string;
  type: MonitoringDeviceType;
  placement: DevicePlacement;
  areaName: string | null;
}

export interface DeviceLabelsInput {
  locale: 'ar' | 'en';
  siteName: string;
  customerName: string;
  companyName: string;
  devices: LabelDevice[];
}

export async function renderDeviceLabels(
  env: PdfEnv,
  input: DeviceLabelsInput,
): Promise<Blob> {
  const rtl = input.locale === 'ar';
  const doc = new env.PDFDocument({
    size: 'A4',
    margin: 0,
    info: {
      Title: `${input.siteName} — QR`,
      Author: input.companyName,
      Creator: 'IPCMS',
    },
  });
  registerPdfFonts(doc, env.fonts);
  const text = new PdfText(doc, rtl ? 'rtl' : 'ltr');
  const done = collectPdf(doc);

  const perPage = COLS * ROWS;
  input.devices.forEach((device, index) => {
    if (index > 0 && index % perPage === 0)
      doc.addPage({ size: 'A4', margin: 0 });
    const slot = index % perPage;
    // Fill the sheet in reading order: right-to-left for Arabic.
    const col = rtl ? COLS - 1 - (slot % COLS) : slot % COLS;
    const row = Math.floor(slot / COLS);
    const x = MARGIN_LEFT + col * PITCH_X;
    const y = MARGIN_TOP + row * LABEL_H;
    drawLabel(doc, text, input, device, x, y, rtl);
  });
  doc.end();
  return done;
}

function drawLabel(
  doc: PDFKit.PDFDocument,
  text: PdfText,
  input: DeviceLabelsInput,
  device: LabelDevice,
  x: number,
  y: number,
  rtl: boolean,
) {
  // A hairline guide, so a sheet printed on plain paper can be cut.
  doc.save();
  doc
    .roundedRect(x + 1, y + 1, LABEL_W - 2, LABEL_H - 2, 4)
    .lineWidth(0.3)
    .strokeColor('#C9D6D2')
    .stroke();
  doc.restore();

  // Inset a little more than the text, for the QR's quiet zone.
  const qrPad = PAD + 1 * MM;
  const qrSize = LABEL_H - qrPad * 2;
  const qrX = rtl ? x + LABEL_W - qrPad - qrSize : x + qrPad;
  drawQr(doc, qrPayload(device.id), qrX, y + qrPad, qrSize);

  const textW = LABEL_W - qrSize - qrPad - PAD * 2;
  const textX = rtl ? x + PAD : x + qrPad + qrSize + PAD;
  let ty = y + PAD + 1;
  text.line(
    device.code,
    {
      x: textX,
      y: ty,
      width: textW,
      weight: 700,
      size: 13,
      color: '#12362F',
    },
    'ltr',
  );
  ty += 18;
  ty += text.box(DEVICE_TYPE_LABELS[input.locale][device.type], {
    x: textX,
    y: ty,
    width: textW,
    size: 7.5,
    maxLines: 1,
  });
  const where = [
    device.areaName,
    PLACEMENT_LABELS[input.locale][device.placement],
  ]
    .filter(Boolean)
    .join(' · ');
  ty += text.box(where, {
    x: textX,
    y: ty,
    width: textW,
    size: 6.5,
    color: '#5B6C67',
    maxLines: 2,
    leading: 1.3,
  });
  text.box(input.siteName, {
    x: textX,
    y: ty,
    width: textW,
    size: 6.5,
    color: '#5B6C67',
    maxLines: 1,
  });
}

function drawQr(
  doc: PDFKit.PDFDocument,
  payload: string,
  x: number,
  y: number,
  size: number,
) {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const cell = size / n;
  doc.save();
  doc.fillColor('#000000');
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      // Slight overlap avoids hairline gaps between neighbouring squares.
      if (qr.modules.get(r, c))
        doc.rect(x + c * cell, y + r * cell, cell + 0.05, cell + 0.05);
    }
  }
  doc.fill();
  doc.restore();
}
