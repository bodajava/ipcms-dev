import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

/**
 * An ASCII fallback for the plain `filename=` parameter. Node refuses any
 * header character above U+00FF (ERR_INVALID_CHAR), which is how every
 * Arabic-titled PDF used to fail with a 500.
 */
export function asciiFilename(name: string) {
  return (
    name
      .normalize('NFKD')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/["\\/;:*?<>|]+/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 80) || 'document'
  );
}

/** A readable name for `filename*`, which carries the real (UTF-8) title. */
export function documentFilename(title: string) {
  return (
    title
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || 'document'
  );
}

export function contentDisposition(name: string) {
  const readable = documentFilename(name);
  return `attachment; filename="${asciiFilename(readable)}.pdf"; filename*=UTF-8''${encodeURIComponent(readable)}.pdf`;
}

/**
 * Sets the headers for a PDF download and wraps the bytes for Nest. A bare
 * Buffer returned from a handler is serialised as JSON
 * (`{"type":"Buffer","data":[...]}`), not sent as bytes.
 */
export function pdfResponse(res: Response, pdf: Buffer, name: string) {
  sendPdfHeaders(res, pdf, name);
  return new StreamableFile(pdf);
}

/** Sets the headers for a PDF download. */
export function sendPdfHeaders(res: Response, pdf: Buffer, name: string) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', pdf.length);
  res.setHeader('Content-Disposition', contentDisposition(name));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}
