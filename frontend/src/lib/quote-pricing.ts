/**
 * The quote form's live totals. A line-for-line mirror of the server's
 * backend/src/quotes/quote-pricing.ts, so the figure shown before saving is
 * the figure saved; if they ever disagree, the server's answer is the real
 * one.
 *
 * Every line is rounded half-up to 2dp, line discounts come off first, the
 * flat discount after them, and tax is charged on what is left.
 */
export interface PricingLine {
  quantity: number;
  unitPrice: number;
  discountRate: number;
}

export interface QuoteTotals {
  lineTotals: number[];
  gross: number;
  lineDiscounts: number;
  discountAmount: number;
  discountTotal: number;
  subtotal: number;
  taxTotal: number;
  total: number;
  /** The flat discount is larger than what is left after line discounts. */
  discountTooLarge: boolean;
}

/** Half-up to 2dp without binary-float surprises (1.005 → 1.01). */
export function round2(x: number): number {
  if (!Number.isFinite(x)) return 0;
  const n = Number(x.toPrecision(12));
  if (Math.abs(n) < 1e-6) return 0;
  const sign = n < 0 ? -1 : 1;
  return sign * Number(`${Math.round(Number(`${Math.abs(n)}e2`))}e-2`);
}

export function priceQuote(
  lines: readonly PricingLine[],
  taxRate: number,
  discountAmount: number,
): QuoteTotals {
  let gross = 0;
  let net = 0;
  const lineTotals = lines.map((l) => {
    const qty = Number.isFinite(l.quantity) ? l.quantity : 0;
    const price = Number.isFinite(l.unitPrice) ? l.unitPrice : 0;
    const rate = Math.min(100, Math.max(0, Number.isFinite(l.discountRate) ? l.discountRate : 0));
    const lineGross = round2(qty * price);
    const lineTotal = round2((qty * price * (100 - rate)) / 100);
    gross = round2(gross + lineGross);
    net = round2(net + lineTotal);
    return lineTotal;
  });
  const extra = round2(Math.max(0, discountAmount || 0));
  const lineDiscounts = round2(gross - net);
  const discountTotal = round2(lineDiscounts + extra);
  const subtotal = round2(gross - discountTotal);
  const taxTotal = round2((subtotal * (taxRate || 0)) / 100);
  return {
    lineTotals,
    gross,
    lineDiscounts,
    discountAmount: extra,
    discountTotal,
    subtotal,
    taxTotal,
    total: round2(subtotal + taxTotal),
    discountTooLarge: extra > net,
  };
}
