import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

/**
 * How a quote is priced. One pure function, used by create, edit and revise,
 * and mirrored line for line by frontend/src/lib/quote-pricing.ts so the
 * form's preview shows what the server will store. The server's answer is
 * the real one.
 *
 * Every line is rounded half-up to 2dp, then the header discount comes off,
 * then tax is charged on what is left and rounded once:
 *   gross         = Σ round(qty × unitPrice)
 *   lineTotal     = round(qty × unitPrice × (1 − discountRate/100))
 *   discountTotal = (gross − Σ lineTotal) + discountAmount
 *   subtotal      = gross − discountTotal       (the taxable base)
 *   taxTotal      = round(subtotal × taxRate / 100)
 *   total         = subtotal + taxTotal
 */
export interface PricingLineInput {
  quantity?: number | string | Prisma.Decimal | null;
  unitPrice: number | string | Prisma.Decimal;
  discountRate?: number | string | Prisma.Decimal | null;
}

export interface PricedQuote {
  lines: {
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    discountRate: Prisma.Decimal;
    lineTotal: Prisma.Decimal;
  }[];
  gross: Prisma.Decimal;
  lineDiscounts: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  discountTotal: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  taxTotal: Prisma.Decimal;
  total: Prisma.Decimal;
}

const D = (
  v: number | string | Prisma.Decimal | null | undefined,
  fallback = 0,
) => new Prisma.Decimal(v ?? fallback);
const round2 = (v: Prisma.Decimal) =>
  v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export function priceQuote(
  lines: readonly PricingLineInput[],
  taxRateInput: number | string | Prisma.Decimal = 0,
  discountAmountInput: number | string | Prisma.Decimal = 0,
): PricedQuote {
  const zero = new Prisma.Decimal(0);
  let gross = zero;
  let net = zero;
  const priced = lines.map((line) => {
    const quantity = D(line.quantity, 1);
    const unitPrice = D(line.unitPrice);
    const discountRate = D(line.discountRate);
    if (discountRate.lessThan(0) || discountRate.greaterThan(100)) {
      throw new BadRequestException(
        'A line discount must be between 0 and 100%',
      );
    }
    const lineGross = round2(quantity.mul(unitPrice));
    const lineTotal = round2(
      quantity
        .mul(unitPrice)
        .mul(new Prisma.Decimal(100).sub(discountRate))
        .div(100),
    );
    gross = gross.add(lineGross);
    net = net.add(lineTotal);
    return { quantity, unitPrice, discountRate, lineTotal };
  });

  const discountAmount = round2(D(discountAmountInput));
  if (discountAmount.lessThan(0)) {
    throw new BadRequestException('A discount cannot be negative');
  }
  if (discountAmount.greaterThan(net)) {
    throw new BadRequestException(
      'The extra discount is larger than the quote after line discounts',
    );
  }
  const taxRate = D(taxRateInput);
  const lineDiscounts = gross.sub(net);
  const discountTotal = lineDiscounts.add(discountAmount);
  const subtotal = gross.sub(discountTotal);
  const taxTotal = round2(subtotal.mul(taxRate).div(100));
  return {
    lines: priced,
    gross,
    lineDiscounts,
    discountAmount,
    discountTotal,
    subtotal,
    taxRate,
    taxTotal,
    total: subtotal.add(taxTotal),
  };
}
