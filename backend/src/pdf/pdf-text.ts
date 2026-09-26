/**
 * Bidirectional text for PDFKit.
 *
 * PDFKit hands each `doc.text()` call to fontkit as one run in one font, and
 * the run's direction comes from its first strong character. That breaks the
 * two things every Arabic document here is full of:
 *
 *   - Mixed direction. 'فاتورة INV-2026-0001' or an English customer name
 *     inside an Arabic sentence comes out mirrored or in the wrong order.
 *   - Glyph coverage. The bundled Noto Sans Arabic ships as unicode-range
 *     subsets: the Arabic file has no Latin letters, digits or '-', '.', ':',
 *     so every reference, date and amount laid out in it is blank boxes.
 *
 * This module splits a line into runs of one font face and one direction,
 * orders them visually with a simplified Unicode Bidi Algorithm (rules W/N1
 * for neutrals, L2 for reordering; no explicit embeddings, digits are strong
 * LTR), and draws each run on its own. fontkit reverses a pure Arabic run by
 * itself; a right-to-left run of Latin punctuation is reversed here, with
 * brackets mirrored.
 *
 * The pure functions (sanitize, faceFor, bidiClass, visualRuns, wrapWords)
 * have no PDFKit dependency and are what pdf-text.spec.ts pins.
 */

export type Face = 'ar' | 'la' | 'lx' | 'sy';
export type Direction = 'rtl' | 'ltr';
export type Weight = 400 | 700;
type BidiClass = 'R' | 'L' | 'EN' | 'ES' | 'ET' | 'CS' | 'N';
type Resolved = 'R' | 'L' | 'EN' | 'AN';

export interface VisualRun {
  text: string;
  face: Face;
  /** Resolved embedding level: odd is right-to-left. */
  level: number;
}

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN = '۰۱۲۳۴۵۶۷۸۹';
// LRM, RLM, ALM, the embeddings/overrides and the isolates. The layout here
// decides direction itself; a stray control from pasted text would only
// confuse the measurement.
const BIDI_CONTROLS = /[‎‏؜‪-‮⁦-⁩]/g;

/**
 * Normalises text before layout: Arabic-Indic and Persian digits to ASCII
 * (the Arabic subset has no digits of its own that fontkit shapes reliably
 * next to Latin), Arabic decimal/thousands separators to '.'/',', tabs to
 * spaces, superscript digits to plain ones, and bidi control characters
 * removed.
 */
export function sanitize(value: string): string {
  return (
    value
      .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String(PERSIAN.indexOf(d)))
      .replace(/٫/g, '.')
      .replace(/٬/g, ',')
      .replace(BIDI_CONTROLS, '')
      // The bundled fonts have no arrows or check marks, and an arrow would
      // point the wrong way in Arabic anyway: a date range reads "a – b".
      .replace(/\s*[→←↔⟶⇒]\s*/g, ' – ')
      .replace(/[✓✔]/g, '•')
      // Nor superscript or subscript digits: "م²" would print a missing-glyph
      // box, so it becomes "م2" (the NFKC form), the usual plain-text spelling.
      .replace(/[⁰¹²³⁴-⁹₀-₉]/g, (c) => c.normalize('NFKC'))
      .replace(/\t/g, ' ')
      .replace(/\r\n?/g, '\n')
  );
}

function isArabicCodePoint(cp: number) {
  return (
    (cp >= 0x0600 && cp <= 0x06ff) ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0x0870 && cp <= 0x08ff) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfefc)
  );
}

/** Which bundled subset holds the glyph for this code point. */
export function faceFor(cp: number): Face {
  if (isArabicCodePoint(cp)) return 'ar';
  if (
    (cp >= 0x0100 && cp <= 0x024f) ||
    (cp >= 0x1e00 && cp <= 0x1eff) ||
    (cp >= 0x20a0 && cp <= 0x20c0 && cp !== 0x20ac)
  )
    return 'lx';
  if (
    (cp >= 0x2190 && cp <= 0x21ff && cp !== 0x2191 && cp !== 0x2193) ||
    (cp >= 0x2300 && cp <= 0x23ff) ||
    (cp >= 0x25a0 && cp <= 0x27bf)
  )
    return 'sy';
  return 'la';
}

// Arabic punctuation is neutral in the UBA (comma, semicolon, question mark,
// percent and separators), so it follows its neighbours like '.' does.
const ARABIC_NEUTRALS = new Set([
  0x060c, 0x061b, 0x061f, 0x066b, 0x066c, 0x066d, 0x06d4,
]);
const EUROPEAN_TERMINATORS = new Set([...'%#$°£€‰٪¢¥']);
const COMMON_SEPARATORS = new Set([...',.:/']);
const EUROPEAN_SEPARATORS = new Set([...'+-']);

/**
 * Bidi character types, reduced to what this renderer needs: R (Arabic
 * letters), L, EN (ASCII digits), ES/ET/CS (the separators and terminators
 * that attach to numbers) and N for everything else.
 */
export function bidiClass(cp: number): BidiClass {
  const ch = String.fromCodePoint(cp);
  if (cp >= 0x30 && cp <= 0x39) return 'EN';
  if (EUROPEAN_TERMINATORS.has(ch)) return 'ET';
  if (COMMON_SEPARATORS.has(ch)) return 'CS';
  if (EUROPEAN_SEPARATORS.has(ch)) return 'ES';
  if ((cp >= 0x0590 && cp <= 0x05ff) || isArabicCodePoint(cp)) {
    if (ARABIC_NEUTRALS.has(cp)) return 'N';
    return 'R';
  }
  return /[\p{L}\p{N}]/u.test(ch) ? 'L' : 'N';
}

const MIRROR: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '<': '>',
  '>': '<',
  '«': '»',
  '»': '«',
};

/**
 * Resolves weak and neutral types to R, L, EN or AN (UBA rules W2-W7, N1-N2,
 * simplified: no embeddings, and a '-' between two Arabic-context numbers is
 * kept with them so a date or reference reads as one unit).
 */
function resolveTypes(
  classes: BidiClass[],
  base: Direction,
  cps: number[] = [],
): Resolved[] {
  const n = classes.length;
  const t: string[] = [...classes];
  // W2: a number after Arabic letters is an Arabic number.
  let lastStrong: 'R' | 'L' | null = null;
  for (let i = 0; i < n; i += 1) {
    if (t[i] === 'R' || t[i] === 'L') lastStrong = t[i] as 'R' | 'L';
    else if (t[i] === 'EN' && lastStrong === 'R') t[i] = 'AN';
  }
  // W4: a single separator between two numbers of the same kind joins them.
  for (let i = 1; i < n - 1; i += 1) {
    if (t[i] !== 'CS' && t[i] !== 'ES') continue;
    const a = t[i - 1];
    const b = t[i + 1];
    if ((a === 'EN' || a === 'AN') && a === b) t[i] = a;
  }
  // W5: terminators ('%', currency) next to a European number join it.
  for (let i = 0; i < n; i += 1) {
    if (t[i] !== 'ET') continue;
    let j = i;
    while (j < n && t[j] === 'ET') j += 1;
    if ((i > 0 && t[i - 1] === 'EN') || (j < n && t[j] === 'EN'))
      for (let k = i; k < j; k += 1) t[k] = 'EN';
    i = j - 1;
  }
  // W6: whatever separators are left are neutral.
  for (let i = 0; i < n; i += 1)
    if (t[i] === 'ES' || t[i] === 'ET' || t[i] === 'CS') t[i] = 'N';
  // W7: a European number in a Latin context is simply Latin.
  lastStrong = base === 'ltr' ? 'L' : null;
  for (let i = 0; i < n; i += 1) {
    if (t[i] === 'R' || t[i] === 'L') lastStrong = t[i] as 'R' | 'L';
    else if (t[i] === 'EN' && lastStrong === 'L') t[i] = 'L';
  }
  // N0 (simplified): a bracket pair takes one direction for both ends, so
  // "Senior Management (seed)" in an Arabic line keeps its closing bracket.
  // Inside a matching-direction strong wins; otherwise the opposite direction
  // is used when the text before the pair has it too.
  const OPEN: Record<number, number> = { 0x28: 0x29, 0x5b: 0x5d, 0x7b: 0x7d };
  const stack: { close: number; at: number }[] = [];
  const pairs: [number, number][] = [];
  for (let i = 0; i < n; i += 1) {
    if (t[i] !== 'N') continue;
    const cp = cps[i];
    if (cp !== undefined && OPEN[cp] !== undefined) {
      stack.push({ close: OPEN[cp], at: i });
    } else if (cp !== undefined) {
      for (let k = stack.length - 1; k >= 0; k -= 1)
        if (stack[k].close === cp) {
          pairs.push([stack[k].at, i]);
          stack.length = k;
          break;
        }
    }
  }
  const strongOf = (c: string): 'R' | 'L' | null =>
    c === 'L' ? 'L' : c === 'R' || c === 'EN' || c === 'AN' ? 'R' : null;
  const embedding: 'R' | 'L' = base === 'rtl' ? 'R' : 'L';
  pairs.sort((a, b) => a[0] - b[0]);
  for (const [o, c] of pairs) {
    let matches = false;
    let opposite = false;
    for (let k = o + 1; k < c; k += 1) {
      const d = strongOf(t[k]);
      if (d === embedding) matches = true;
      else if (d) opposite = true;
    }
    let dir: 'R' | 'L' | null = null;
    if (matches) dir = embedding;
    else if (opposite) {
      let before: 'R' | 'L' = embedding;
      for (let k = o - 1; k >= 0; k -= 1) {
        const d = strongOf(t[k]);
        if (d) {
          before = d;
          break;
        }
      }
      dir = before !== embedding ? before : embedding;
    }
    if (dir) {
      t[o] = dir;
      t[c] = dir;
    }
  }

  // N1/N2: neutrals between two runs of the same direction take it (numbers
  // count as R here); otherwise they take the paragraph direction.
  const dirOf = (c: string): 'R' | 'L' => (c === 'L' ? 'L' : 'R');
  const baseDir: 'R' | 'L' = base === 'rtl' ? 'R' : 'L';
  for (let i = 0; i < n;) {
    if (t[i] !== 'N') {
      i += 1;
      continue;
    }
    let j = i;
    while (j < n && t[j] === 'N') j += 1;
    const before = i > 0 ? dirOf(t[i - 1]) : baseDir;
    const after = j < n ? dirOf(t[j]) : baseDir;
    const dir = before === after ? before : baseDir;
    for (let k = i; k < j; k += 1) t[k] = dir;
    i = j;
  }
  return t as Resolved[];
}

/**
 * Splits one line (no '\n') into runs in VISUAL order, left to right.
 * `text` of each run is what to hand to PDFKit: an Arabic-face RTL run stays
 * in logical order because fontkit reverses it; any other RTL run is already
 * reversed and mirrored.
 */
export function visualRuns(line: string, base: Direction): VisualRun[] {
  const chars = [...line];
  if (!chars.length) return [];
  const cps = chars.map((c) => c.codePointAt(0)!);
  const resolved = resolveTypes(cps.map(bidiClass), base, cps);

  // I1/I2: implicit levels.
  const levels = resolved.map((c) =>
    base === 'rtl' ? (c === 'R' ? 1 : 2) : c === 'L' ? 0 : c === 'R' ? 1 : 2,
  );

  // Faces. A space borrows the face of its neighbour at the same level, so an
  // Arabic phrase stays one run and fontkit shapes and orders it whole.
  const faces: Array<Face | null> = cps.map((cp) =>
    cp === 0x20 || cp === 0xa0 ? null : faceFor(cp),
  );
  for (let i = 0; i < faces.length; i += 1) {
    if (faces[i]) continue;
    let face: Face | null = null;
    for (let k = i - 1; k >= 0 && levels[k] === levels[i]; k -= 1)
      if (faces[k]) {
        face = faces[k];
        break;
      }
    if (!face)
      for (let k = i + 1; k < faces.length && levels[k] === levels[i]; k += 1)
        if (faces[k]) {
          face = faces[k];
          break;
        }
    faces[i] = face ?? 'la';
  }

  const runs: VisualRun[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const last = runs[runs.length - 1];
    if (last && last.level === levels[i] && last.face === faces[i]) {
      last.text += chars[i];
    } else {
      runs.push({ text: chars[i], face: faces[i]!, level: levels[i] });
    }
  }

  // L2: from the highest level down to the lowest odd one, reverse every
  // maximal sequence of runs at that level or above.
  const max = Math.max(...runs.map((r) => r.level));
  const minOdd = Math.min(
    ...runs.map((r) => (r.level % 2 === 1 ? r.level : r.level + 1)),
  );
  for (let level = max; level >= minOdd; level -= 1) {
    for (let i = 0; i < runs.length;) {
      if (runs[i].level < level) {
        i += 1;
        continue;
      }
      let j = i;
      while (j < runs.length && runs[j].level >= level) j += 1;
      const reversed = runs.slice(i, j).reverse();
      runs.splice(i, j - i, ...reversed);
      i = j;
    }
  }

  return runs.map((run) => {
    if (run.level % 2 === 0 || run.face === 'ar') return run;
    return {
      ...run,
      text: [...run.text]
        .reverse()
        .map((c) => MIRROR[c] ?? c)
        .join(''),
    };
  });
}

/**
 * The direction a piece of text reads in on its own (UBA P2/P3, what HTML's
 * dir="auto" and <bdi> do): the first Arabic or Latin letter decides, and
 * text with neither takes the document's direction. Each cell, label and
 * paragraph is its own bidi paragraph, so an Arabic phrase in an English
 * document reads right to left instead of being scrambled around its digits.
 * Alignment still follows the document.
 */
export function paragraphDirection(
  text: string,
  fallback: Direction,
): Direction {
  for (const ch of text) {
    const c = bidiClass(ch.codePointAt(0)!);
    if (c === 'R') return 'rtl';
    if (c === 'L') return 'ltr';
  }
  return fallback;
}

/**
 * Greedy word wrap in logical order. `measure` returns the width of a string;
 * words longer than the line are broken by character.
 */
export function wrapWords(
  text: string,
  width: number,
  measure: (s: string) => number,
): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/ +/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    const space = measure(' ');
    let line = '';
    let lineWidth = 0;
    for (const word of words) {
      const w = measure(word);
      if (w > width) {
        // Break the long token itself: an address or a URL with no spaces.
        if (line) {
          out.push(line);
          line = '';
          lineWidth = 0;
        }
        let chunk = '';
        for (const ch of [...word]) {
          if (chunk && measure(chunk + ch) > width) {
            out.push(chunk);
            chunk = '';
          }
          chunk += ch;
        }
        line = chunk;
        lineWidth = measure(chunk);
        continue;
      }
      if (!line) {
        line = word;
        lineWidth = w;
      } else if (lineWidth + space + w <= width) {
        line += ` ${word}`;
        lineWidth += space + w;
      } else {
        out.push(line);
        line = word;
        lineWidth = w;
      }
    }
    out.push(line);
  }
  return out;
}

export interface BoxOptions {
  x: number;
  y: number;
  width: number;
  /** Logical alignment: 'start' is the right edge in RTL. */
  align?: 'start' | 'end' | 'center';
  weight?: Weight;
  size?: number;
  color?: string;
  maxLines?: number;
  /** Line height as a multiple of the font size. */
  leading?: number;
}

// 'rtla' (right-to-left alternates) mirrors brackets. Only Arabic runs get
// it: a Latin run in RTL has already been mirrored by visualRuns.
const AR_FEATURES: PDFKit.Mixins.TextOptions['features'] = [
  'rtla',
  'calt',
  'liga',
];
const LATIN_FEATURES: PDFKit.Mixins.TextOptions['features'] = ['calt', 'liga'];
const featuresFor = (face: Face) =>
  face === 'ar' ? AR_FEATURES : LATIN_FEATURES;

/** PDFKit face names registered by registerPdfFonts(). */
export function faceName(face: Face, weight: Weight) {
  return `${face}-${weight}`;
}

/**
 * Text drawing on top of PDFKit that handles direction and font subsets.
 * Every string the renderer draws goes through here, never doc.text directly.
 */
export class PdfText {
  private readonly cache = new Map<string, number>();

  constructor(
    private readonly doc: PDFKit.PDFDocument,
    readonly dir: Direction,
  ) {}

  get rtl() {
    return this.dir === 'rtl';
  }

  /** Width of a single line. */
  width(text: string, weight: Weight = 400, size = 10): number {
    const clean = sanitize(text);
    const key = `${weight}|${size}|${clean}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    let total = 0;
    for (const run of visualRuns(clean, this.dir)) {
      total += this.doc
        .font(faceName(run.face, weight))
        .fontSize(size)
        .widthOfString(run.text, { features: featuresFor(run.face) });
    }
    if (this.cache.size > 20_000) this.cache.clear();
    this.cache.set(key, total);
    return total;
  }

  lines(text: string, width: number, weight: Weight = 400, size = 10) {
    return wrapWords(sanitize(text), width, (s) => this.width(s, weight, size));
  }

  lineHeight(size = 10, leading = 1.5) {
    return size * leading;
  }

  heightOf(text: string, opts: Omit<BoxOptions, 'x' | 'y'>): number {
    const size = opts.size ?? 10;
    let n = this.lines(text, opts.width, opts.weight ?? 400, size).length;
    if (opts.maxLines) n = Math.min(n, opts.maxLines);
    return n * this.lineHeight(size, opts.leading);
  }

  /** Draws a wrapped block and returns its height. */
  box(text: string, opts: BoxOptions): number {
    const size = opts.size ?? 10;
    const weight = opts.weight ?? 400;
    const lh = this.lineHeight(size, opts.leading);
    let lines = this.lines(text, opts.width, weight, size);
    if (opts.maxLines && lines.length > opts.maxLines) {
      lines = lines.slice(0, opts.maxLines);
      const last = lines.length - 1;
      let cut = lines[last];
      while (cut && this.width(`${cut}…`, weight, size) > opts.width)
        cut = [...cut].slice(0, -1).join('');
      lines[last] = `${cut.trimEnd()}…`;
    }
    const dir = paragraphDirection(text, this.dir);
    lines.forEach((line, i) =>
      this.line(line, { ...opts, y: opts.y + i * lh, size, weight }, dir),
    );
    return lines.length * lh;
  }

  /** Draws one line without wrapping. */
  line(text: string, opts: BoxOptions, dir?: Direction) {
    const size = opts.size ?? 10;
    const weight = opts.weight ?? 400;
    const clean = sanitize(text);
    const runs = visualRuns(clean, dir ?? paragraphDirection(clean, this.dir));
    const widths = runs.map((r) =>
      this.doc
        .font(faceName(r.face, weight))
        .fontSize(size)
        .widthOfString(r.text, { features: featuresFor(r.face) }),
    );
    const total = widths.reduce((a, b) => a + b, 0);
    const align = opts.align ?? 'start';
    const toRight =
      align === 'center' ? null : (align === 'start') === this.rtl;
    let cx =
      toRight === null
        ? opts.x + (opts.width - total) / 2
        : toRight
          ? opts.x + opts.width - total
          : opts.x;
    // PDFKit puts the baseline at y + ascender (1.374em for Noto). Pull the
    // glyphs up so the line box is `leading` em tall with the text centred.
    const drawY = opts.y - size * 0.25;
    this.doc.fillColor(opts.color ?? '#253B35');
    runs.forEach((run, i) => {
      this.doc
        .font(faceName(run.face, weight))
        .fontSize(size)
        .text(run.text, cx, drawY, {
          lineBreak: false,
          features: featuresFor(run.face),
        });
      cx += widths[i];
    });
  }
}
