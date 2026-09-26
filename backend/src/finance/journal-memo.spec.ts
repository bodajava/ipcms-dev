import {
  JOURNAL_MEMO_KEYS,
  memoColumns,
  memoText,
  type JournalMemo,
} from './journal-memo';

/**
 * Journal memos are stored as a key and parameters and worded on screen in
 * the reader's language (finance.memo.* in the frontend messages). The
 * English wording kept in `memo` is what the journal search matches, so it
 * must stay the sentence the books have always used.
 */
describe('journal memos', () => {
  const cases: [JournalMemo, string][] = [
    [{ key: 'invoice', params: { reference: 'INV-1' } }, 'Invoice INV-1'],
    [
      { key: 'invoicePayment', params: { reference: 'INV-1' } },
      'Payment on INV-1',
    ],
    [{ key: 'expense', params: { description: 'Diesel' } }, 'Expense: Diesel'],
    [
      { key: 'expensePaid', params: { description: 'Diesel' } },
      'Expense paid: Diesel',
    ],
    [
      { key: 'payroll', params: { reference: 'PAY-2026-08' } },
      'Payroll PAY-2026-08',
    ],
    [
      {
        key: 'supplierBill',
        params: {
          reference: 'BILL-1',
          supplier: 'Garage',
          supplierInvoiceNo: 'MS-7',
        },
      },
      'Bill BILL-1 · Garage MS-7',
    ],
    [
      {
        key: 'supplierPayment',
        params: { reference: 'SPAY-1', supplier: 'Garage' },
      },
      'Payment SPAY-1 to Garage',
    ],
    [
      { key: 'openingBalance', params: { account: 'Main cash box' } },
      'Opening balance of Main cash box',
    ],
    [
      { key: 'transfer', params: { from: 'Cash', to: 'CIB' } },
      'Transfer Cash → CIB',
    ],
    [
      { key: 'reversal', params: { reference: 'JV-1', reason: 'Typo' } },
      'Reversal of JV-1: Typo',
    ],
  ];

  it.each(cases)('words %j in English for search', (memo, text) => {
    expect(memoText(memo)).toBe(text);
  });

  it('has a case for every key', () => {
    expect(cases.map(([m]) => m.key).sort()).toEqual(
      [...JOURNAL_MEMO_KEYS].sort(),
    );
  });

  it('stores the key and parameters beside the sentence', () => {
    expect(
      memoColumns({ key: 'invoice', params: { reference: 'INV-1' } }),
    ).toEqual({
      memo: 'Invoice INV-1',
      memoKey: 'invoice',
      memoParams: { reference: 'INV-1' },
    });
  });

  it('keeps free text as typed, without a key', () => {
    expect(memoColumns('Petty cash top-up')).toEqual({
      memo: 'Petty cash top-up',
      memoKey: null,
      memoParams: undefined,
    });
  });

  it('cuts the sentence to the column, never the parameters', () => {
    const description = 'x'.repeat(191);
    const cols = memoColumns({ key: 'expense', params: { description } });
    expect(cols.memo).toHaveLength(191);
    expect(cols.memoParams).toEqual({ description });
  });
});
