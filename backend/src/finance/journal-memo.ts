/**
 * What a system-posted journal entry is about, stored as a key and its
 * parameters rather than as a sentence.
 *
 * Memos used to be English sentences written at posting time ("Invoice
 * INV-…", "Payment on INV-…"), so the Arabic ledger, journal and treasury
 * screens — and the PDFs made from them — read in English. The entry now
 * keeps `memoKey` + `memoParams` as well, and every screen renders the text
 * in the reader's locale from messages/{ar,en}.json (finance.memo.*), the way
 * notifications already do. `memo` still holds the English rendering: it is
 * what the journal search matches, and what an entry without a key (manual
 * entries, a transfer with its own note) shows as typed.
 *
 * The parameters are data from the source document — references, names, a
 * person's description or reason — never words that would need translating.
 */
export type JournalMemo =
  | { key: 'invoice'; params: { reference: string } }
  | { key: 'invoicePayment'; params: { reference: string } }
  | { key: 'expense'; params: { description: string } }
  | { key: 'expensePaid'; params: { description: string } }
  | { key: 'payroll'; params: { reference: string } }
  | {
      key: 'supplierBill';
      params: {
        reference: string;
        supplier: string;
        supplierInvoiceNo: string;
      };
    }
  | { key: 'supplierPayment'; params: { reference: string; supplier: string } }
  | { key: 'openingBalance'; params: { account: string } }
  | { key: 'transfer'; params: { from: string; to: string } }
  | { key: 'reversal'; params: { reference: string; reason: string } };

export type JournalMemoKey = JournalMemo['key'];

export const JOURNAL_MEMO_KEYS: readonly JournalMemoKey[] = [
  'invoice',
  'invoicePayment',
  'expense',
  'expensePaid',
  'payroll',
  'supplierBill',
  'supplierPayment',
  'openingBalance',
  'transfer',
  'reversal',
];

/** The English sentence kept in `memo`, for search and as the fallback. */
export function memoText(memo: JournalMemo): string {
  switch (memo.key) {
    case 'invoice':
      return `Invoice ${memo.params.reference}`;
    case 'invoicePayment':
      return `Payment on ${memo.params.reference}`;
    case 'expense':
      return `Expense: ${memo.params.description}`;
    case 'expensePaid':
      return `Expense paid: ${memo.params.description}`;
    case 'payroll':
      return `Payroll ${memo.params.reference}`;
    case 'supplierBill':
      return `Bill ${memo.params.reference} · ${memo.params.supplier} ${memo.params.supplierInvoiceNo}`;
    case 'supplierPayment':
      return `Payment ${memo.params.reference} to ${memo.params.supplier}`;
    case 'openingBalance':
      return `Opening balance of ${memo.params.account}`;
    case 'transfer':
      return `Transfer ${memo.params.from} → ${memo.params.to}`;
    case 'reversal':
      return `Reversal of ${memo.params.reference}: ${memo.params.reason}`;
  }
}

/** The three columns a memo is stored in. */
export function memoColumns(memo: string | JournalMemo) {
  if (typeof memo === 'string') {
    return { memo: memo.slice(0, 191), memoKey: null, memoParams: undefined };
  }
  return {
    memo: memoText(memo).slice(0, 191),
    memoKey: memo.key,
    memoParams: memo.params,
  };
}
