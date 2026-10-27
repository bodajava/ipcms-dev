/**
 * PDFKit's browser build, loaded on demand so ~2.4 MB of PDF engine never
 * lands in the main bundle. `pdfkit.standalone.js` is the Browserify build:
 * it brings its own Buffer/stream/zlib, unlike the package's `main`/`module`
 * entries which import Node's fs and zlib.
 */
export type PdfKit = PDFKit.PDFDocument;

let pending: Promise<PdfKit> | null = null;

export function loadPdfKit(): Promise<PdfKit> {
  pending ??= import('pdfkit/js/pdfkit.standalone')
    .then((mod) => {
      // Turbopack exposes a CommonJS module as `default`; a plain script as itself.
      const ctor = (mod as unknown as { default?: PdfKit }).default ?? (mod as unknown as PdfKit);
      return ctor;
    })
    .catch((err) => {
      pending = null;
      throw err;
    });
  return pending;
}

/** Collects PDFKit's output stream into a Blob once the document ends. */
export function collectPdf(doc: PDFKit.PDFDocument): Promise<Blob> {
  const chunks: Uint8Array[] = [];
  return new Promise<Blob>((resolve, reject) => {
    doc.on('data', (chunk: Uint8Array) => chunks.push(chunk));
    doc.on('end', () => resolve(new Blob(chunks as unknown as BlobPart[], { type: 'application/pdf' })));
    doc.on('error', reject);
  });
}
