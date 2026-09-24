/**
 * A PDF download must survive an Arabic title (Node refuses header bytes
 * above U+00FF, which used to turn every Arabic export into a 500) and must
 * reach the client as bytes, not as a JSON-serialised Buffer.
 */
import { StreamableFile } from '@nestjs/common';
import { ServerResponse, IncomingMessage } from 'http';
import { Socket } from 'net';
import { contentDisposition, pdfResponse } from './pdf-response';

describe('pdf-response', () => {
  it('builds a Content-Disposition Node accepts for an Arabic title', () => {
    const header = contentDisposition('فاتورة ضريبية INV-2026-000003');
    expect(header).toContain('filename="INV-2026-000003.pdf"');
    expect(header).toContain("filename*=UTF-8''");
    const res = new ServerResponse(new IncomingMessage(new Socket()));
    expect(() => res.setHeader('Content-Disposition', header)).not.toThrow();
    expect(contentDisposition('قائمة العملاء')).toContain(
      'filename="document.pdf"',
    );
  });

  it('wraps the bytes in a StreamableFile with the PDF headers', () => {
    const res = new ServerResponse(new IncomingMessage(new Socket()));
    const file = pdfResponse(res as never, Buffer.from('%PDF-1.3'), 'تقرير');
    expect(file).toBeInstanceOf(StreamableFile);
    expect(res.getHeader('Content-Type')).toBe('application/pdf');
    expect(res.getHeader('Content-Length')).toBe(8);
    expect(res.getHeader('Cache-Control')).toBe('no-store');
  });
});
