/** Just the part of `qrcode`'s core encoder the label sheet draws from. */
declare module 'qrcode/lib/core/qrcode' {
  interface BitMatrix {
    size: number;
    get(row: number, col: number): number;
  }
  interface QRCodeModel {
    modules: BitMatrix;
  }
  const QRCode: {
    create(data: string, options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }): QRCodeModel;
  };
  export default QRCode;
}
