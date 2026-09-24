import { BadRequestException } from '@nestjs/common';
import { priceQuote } from './quote-pricing';

/**
 * Quote pricing: every line is rounded half-up to 2dp, line discounts come
 * off first, the flat discount after them, and tax is charged on what is
 * left. frontend/src/lib/quote-pricing.ts mirrors this exactly.
 */
describe('priceQuote', () => {
  it('prices plain lines and taxes the subtotal', () => {
    const p = priceQuote(
      [
        { quantity: 2, unitPrice: 100 },
        { quantity: 1, unitPrice: 50.5 },
      ],
      14,
    );
    expect(String(p.gross)).toBe('250.5');
    expect(String(p.discountTotal)).toBe('0');
    expect(String(p.subtotal)).toBe('250.5');
    expect(String(p.taxTotal)).toBe('35.07');
    expect(String(p.total)).toBe('285.57');
  });

  it('takes a line discount off that line only', () => {
    const p = priceQuote(
      [
        { quantity: 1, unitPrice: 1000, discountRate: 10 },
        { quantity: 1, unitPrice: 500 },
      ],
      0,
    );
    expect(String(p.lines[0].lineTotal)).toBe('900');
    expect(String(p.lines[1].lineTotal)).toBe('500');
    expect(String(p.lineDiscounts)).toBe('100');
    expect(String(p.subtotal)).toBe('1400');
  });

  it('applies the header discount after line discounts and before tax', () => {
    const p = priceQuote(
      [{ quantity: 1, unitPrice: 1000, discountRate: 10 }],
      10,
      100,
    );
    expect(String(p.discountTotal)).toBe('200');
    expect(String(p.subtotal)).toBe('800');
    expect(String(p.taxTotal)).toBe('80');
    expect(String(p.total)).toBe('880');
  });

  it('rounds each line half-up to two places', () => {
    const p = priceQuote([{ quantity: 3, unitPrice: 0.335 }], 0);
    // 1.005 → 1.01, not the binary-float 1.00
    expect(String(p.lines[0].lineTotal)).toBe('1.01');
  });

  it('refuses a header discount larger than the discounted lines', () => {
    expect(() =>
      priceQuote([{ quantity: 1, unitPrice: 100, discountRate: 50 }], 0, 60),
    ).toThrow(BadRequestException);
  });
});
