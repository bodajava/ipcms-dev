/**
 * Units of measure as the reader says them. The API stores the enum code
 * (LITRE, KILOGRAM…); anything the server writes for a person — a PDF, an
 * email — prints these instead, the way the frontend does from messages
 * "unit.*".
 */
export const UNIT_LABELS = {
  ar: {
    LITRE: 'لتر',
    MILLILITRE: 'مل',
    KILOGRAM: 'كجم',
    GRAM: 'جم',
    PIECE: 'قطعة',
    PACK: 'عبوة',
  },
  en: {
    LITRE: 'L',
    MILLILITRE: 'mL',
    KILOGRAM: 'kg',
    GRAM: 'g',
    PIECE: 'pc',
    PACK: 'pack',
  },
} as const;

export function unitLabel(unit: string, locale: 'ar' | 'en'): string {
  return (UNIT_LABELS[locale] as Record<string, string>)[unit] ?? unit;
}

/** "١٫٥ لتر" / "1.5 L" — a quantity and its unit in the reader's language. */
export function quantityWithUnit(
  quantity: { toString(): string } | number,
  unit: string,
  locale: 'ar' | 'en',
): string {
  const n = Number(quantity.toString());
  const value = Number.isFinite(n)
    ? new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
        maximumFractionDigits: 3,
      }).format(n)
    : quantity.toString();
  return `${value} ${unitLabel(unit, locale)}`;
}
