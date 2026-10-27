import { faceName, type Face, type Weight } from './pdf-text';

/**
 * The Noto Sans Arabic unicode-range subsets (the same eight files the API
 * bundles in backend/src/pdf/pdf-fonts.ts), served as static files from
 * /fonts and registered with PDFKit as ArrayBuffers.
 */
export const FACES: Face[] = ['ar', 'la', 'lx', 'sy'];
const WEIGHTS: Weight[] = [400, 700];

const SUBSET: Record<Face, string> = {
  ar: 'arabic',
  la: 'latin',
  lx: 'latin-ext',
  sy: 'symbols',
};

export const fontFileName = (face: Face, weight: Weight) =>
  `noto-sans-arabic-${SUBSET[face]}-${weight}-normal.woff`;

export type PdfFontSet = Map<string, ArrayBuffer>;
export type FontFetcher = (file: string) => Promise<ArrayBuffer>;

const fetchFont: FontFetcher = async (file) => {
  const res = await fetch(`/fonts/${file}`, { cache: 'force-cache' });
  if (!res.ok) throw new Error(`PDF Unicode font is not installed (${file}: ${res.status})`);
  return res.arrayBuffer();
};

let shared: Promise<PdfFontSet> | null = null;

/** Downloads the eight faces once; every later PDF reuses the bytes. */
export function loadPdfFonts(fetcher: FontFetcher = fetchFont): Promise<PdfFontSet> {
  const load = async () => {
    const set: PdfFontSet = new Map();
    await Promise.all(
      FACES.flatMap((face) =>
        WEIGHTS.map(async (weight) => {
          set.set(faceName(face, weight), await fetcher(fontFileName(face, weight)));
        }),
      ),
    );
    return set;
  };
  if (fetcher !== fetchFont) return load();
  shared ??= load().catch((err) => {
    shared = null; // a failed download must not poison later attempts
    throw err;
  });
  return shared;
}

/** Registers the eight faces PdfText draws with. */
export function registerPdfFonts(doc: PDFKit.PDFDocument, fonts: PdfFontSet) {
  for (const [name, bytes] of fonts) doc.registerFont(name, bytes);
}
