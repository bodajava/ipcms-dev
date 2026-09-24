import { ServiceUnavailableException } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { faceName, type Face, type Weight } from './pdf-text';

// Literal require.resolve calls, one per file, so a bundler's file tracer
// (Vercel's includeFiles, nft) can see every font the renderer opens.
const BUNDLED: Record<Face, Record<Weight, string>> = {
  ar: {
    400: require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff'),
    700: require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff'),
  },
  la: {
    400: require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-latin-400-normal.woff'),
    700: require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-latin-700-normal.woff'),
  },
  lx: {
    400: require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-latin-ext-400-normal.woff'),
    700: require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-latin-ext-700-normal.woff'),
  },
  sy: {
    400: require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-symbols-400-normal.woff'),
    700: require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-symbols-700-normal.woff'),
  },
};

export const FACES: Face[] = ['ar', 'la', 'lx', 'sy'];
const WEIGHTS: Weight[] = [400, 700];

/** Absolute paths of the bundled subset fonts, for specs. */
export function bundledFontPath(face: Face, weight: Weight) {
  return BUNDLED[face][weight];
}

/**
 * Registers the eight faces PdfText draws with.
 *
 * REPORT_PDF_FONT / REPORT_PDF_BOLD_FONT may point at one full-coverage font
 * (a complete Noto Sans Arabic TTF, say); it is then registered under every
 * face name, and the subset split becomes a no-op.
 */
export function registerPdfFonts(doc: PDFKit.PDFDocument) {
  const override = process.env.REPORT_PDF_FONT;
  const overrideBold = process.env.REPORT_PDF_BOLD_FONT ?? override;
  for (const face of FACES) {
    for (const weight of WEIGHTS) {
      const custom = weight === 700 ? overrideBold : override;
      const path =
        custom && existsSync(custom) ? custom : BUNDLED[face][weight];
      if (!existsSync(path)) {
        throw new ServiceUnavailableException(
          'PDF Unicode font is not installed',
        );
      }
      doc.registerFont(faceName(face, weight), path);
    }
  }
}
