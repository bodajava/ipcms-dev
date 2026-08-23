/**
 * MariaDB has no native array type, so fields that used to be Postgres
 * `String[]` (photoUrls) are stored as JSON. Prisma types those as
 * `Prisma.JsonValue`; this narrows one back to the `string[]` every caller
 * already assumed, since the column only ever holds an array of storage keys.
 */
export function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? (value as string[]) : [];
}
