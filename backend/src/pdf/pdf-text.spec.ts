import { dirname } from 'node:path';
import { FACES, bundledFontPath } from './pdf-fonts';
import {
  faceFor,
  paragraphDirection,
  sanitize,
  visualRuns,
  wrapWords,
} from './pdf-text';

/**
 * The PDF text engine decides, for every string on every document, which of
 * the four font subsets draws each character and in what visual order the
 * pieces go. These pin the real shapes of data the documents carry:
 * references, quantities with Arabic units, money with the Egyptian pound
 * abbreviation, bilingual names, and the glyph coverage that used to turn
 * every English PDF blank.
 */

// fontkit is PDFKit's own dependency, resolved from PDFKit's install so the
// spec checks the exact font parser the renderer uses.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fontkit = require(
  require.resolve('fontkit', {
    paths: [dirname(require.resolve('pdfkit/package.json'))],
  }),
) as {
  openSync(path: string): { hasGlyphForCodePoint(cp: number): boolean };
};

const visual = (s: string, dir: 'rtl' | 'ltr') =>
  visualRuns(s, dir).map((r) => r.text);

describe('pdf-text', () => {
  it('turns Arabic-Indic digits into ASCII and strips bidi controls', () => {
    expect(sanitize('‏١٢٫٥ لتر‎')).toBe('12.5 لتر');
    expect(sanitize('۱۴۰٬۰۰۰')).toBe('140,000');
    // No bundled face has superscripts: an area header must not print a box.
    expect(sanitize('المساحة م²')).toBe('المساحة م2');
    expect(sanitize('Area m³ H₂O')).toBe('Area m3 H2O');
    // No arrow glyphs in the fonts: a range becomes an en dash.
    expect(sanitize('1 Jan 2026 → 31 Dec 2026')).toBe(
      '1 Jan 2026 – 31 Dec 2026',
    );
  });

  it('keeps a reference after an Arabic word as one left-to-right unit on its left', () => {
    expect(visual('فاتورة INV-2026-0001', 'rtl')).toEqual([
      'INV-2026-0001',
      'فاتورة ',
    ]);
  });

  it('puts a quantity to the right of its Arabic unit in RTL', () => {
    expect(visual('12.5 لتر', 'rtl')).toEqual([' لتر', '12.5']);
  });

  it('reads money with the Egyptian pound abbreviation correctly', () => {
    // The amount is rightmost; the abbreviation and its dots follow leftwards.
    // (' ج' is an Arabic-face run, handed over in logical order.)
    expect(visual('1,250.00 ج.م.', 'rtl')).toEqual([
      '.',
      'م',
      '.',
      ' ج',
      '1,250.00',
    ]);
  });

  it('keeps a Latin name and an Arabic name in their own order', () => {
    expect(visual('Ahmed Ali · أحمد', 'ltr')).toEqual(['Ahmed Ali · ', 'أحمد']);
    expect(visual('ACME لتر', 'rtl')).toEqual([' لتر', 'ACME']);
  });

  it('keeps a percentage with its number and mirrors brackets in RTL', () => {
    expect(visual('مبيد (Deltamethrin 2.5%)', 'rtl')).toEqual([
      '(',
      'Deltamethrin 2.5%',
      ')',
      'مبيد ',
    ]);
  });

  it('keeps a Latin name with its closing bracket in an Arabic line', () => {
    expect(visual('أُنشئ بواسطة: Senior Management (seed)', 'rtl')).toEqual([
      'Senior Management (seed)',
      ' :',
      'أُنشئ بواسطة',
    ]);
  });

  it('keeps a number inside an Arabic sentence in the sentence', () => {
    const runs = visualRuns('تنفيذ 12 زيارة', 'rtl');
    expect(runs.map((r) => r.text)).toEqual([' زيارة', '12', 'تنفيذ ']);
    // Arabic-face runs stay logical; fontkit reverses them itself.
    expect(runs[0].face).toBe('ar');
  });

  it('picks the reading direction of a string from its first letter', () => {
    expect(paragraphDirection('الضريبة (14%)', 'ltr')).toBe('rtl');
    expect(paragraphDirection('INV-1 فاتورة', 'rtl')).toBe('ltr');
    expect(paragraphDirection('2026-09-24', 'rtl')).toBe('rtl');
  });

  it('wraps on spaces and breaks a word longer than the line', () => {
    const measure = (s: string) => s.length;
    expect(wrapWords('aa bb cc', 5, measure)).toEqual(['aa bb', 'cc']);
    expect(wrapWords('abcdefgh', 3, measure)).toEqual(['abc', 'def', 'gh']);
    expect(wrapWords('a\n\nb', 10, measure)).toEqual(['a', '', 'b']);
  });

  it('routes every character of real document text to a font that has its glyph', () => {
    const fonts = Object.fromEntries(
      FACES.map((f) => [f, fontkit.openSync(bundledFontPath(f, 400))]),
    );
    const samples = [
      'فاتورة ضريبية INV-2026-0001 — الإجمالي: 1,250.00 ج.م.',
      'Pest Control Company · Tax no.: 123-456-789',
      'Généré le 24/09/2026 à 11:14 (Ł ő ş)',
      'info@acme.com +20 100 000 0000 #12 50% ×2 • € …',
      'مبيد حشري (Deltamethrin 2.5%)، طعم قوارض؛ هل تم؟',
    ];
    const missing: string[] = [];
    for (const sample of samples) {
      for (const ch of sanitize(sample)) {
        const cp = ch.codePointAt(0)!;
        if (cp === 0x20) continue;
        if (!fonts[faceFor(cp)].hasGlyphForCodePoint(cp))
          missing.push(`${ch} U+${cp.toString(16)} → ${faceFor(cp)}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
