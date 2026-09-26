"use client";

import { useTranslations } from "next-intl";
import type { JournalMemoFields } from "@/lib/api";

/**
 * The memo keys the server writes (backend/src/finance/journal-memo.ts),
 * each with a sentence under finance.memo in messages/{ar,en}.json.
 */
const MEMO_KEYS = new Set([
  "invoice",
  "invoicePayment",
  "expense",
  "expensePaid",
  "payroll",
  "supplierBill",
  "supplierPayment",
  "openingBalance",
  "transfer",
  "reversal",
]);

/**
 * A journal entry's memo in the reader's language.
 *
 * A system-posted entry stores what it is about as a key and parameters
 * (the invoice reference, the supplier, a claim's description), so the
 * Arabic ledger reads "فاتورة INV-…" rather than "Invoice INV-…" — on
 * screen and in the PDFs made from these screens. A manual entry, a transfer
 * with its own note, or a key this build does not know shows the stored text.
 */
export function useJournalMemo() {
  const t = useTranslations("finance.memo");
  return (entry: JournalMemoFields | null | undefined) => {
    if (!entry) return "";
    const key = entry.memoKey;
    if (!key || !MEMO_KEYS.has(key)) return entry.memo;
    const params = Object.fromEntries(
      Object.entries(entry.memoParams ?? {}).map(([k, v]) => [k, String(v ?? "")]),
    );
    return t(key, params);
  };
}
