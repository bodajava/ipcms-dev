-- AlterTable
ALTER TABLE `JournalEntry` ADD COLUMN `memoKey` VARCHAR(40) NULL,
    ADD COLUMN `memoParams` JSON NULL;

-- Backfill: entries posted before the key existed get one from the document
-- they came from, so the Arabic screens translate them too. Each statement
-- only touches rows still without a key, so the order below decides the few
-- cases a source type is ambiguous (payroll before other expense payouts).

UPDATE `JournalEntry` j
  JOIN `Invoice` i ON i.`id` = j.`sourceId`
SET j.`memoKey` = 'invoice',
    j.`memoParams` = JSON_OBJECT('reference', i.`reference`)
WHERE j.`sourceType` = 'INVOICE' AND j.`memoKey` IS NULL;

UPDATE `JournalEntry` j
  JOIN `Payment` p ON p.`id` = j.`sourceId`
  JOIN `Invoice` i ON i.`id` = p.`invoiceId`
SET j.`memoKey` = 'invoicePayment',
    j.`memoParams` = JSON_OBJECT('reference', i.`reference`)
WHERE j.`sourceType` = 'CUSTOMER_PAYMENT' AND j.`memoKey` IS NULL;

UPDATE `JournalEntry` j
  JOIN `Expense` e ON e.`id` = j.`sourceId`
SET j.`memoKey` = 'expense',
    j.`memoParams` = JSON_OBJECT('description', e.`description`)
WHERE j.`sourceType` = 'EXPENSE' AND j.`memoKey` IS NULL;

UPDATE `JournalEntry` j
  JOIN `Expense` e ON e.`id` = j.`sourceId`
  JOIN `PayrollRun` r ON r.`id` = e.`payrollRunId`
SET j.`memoKey` = 'payroll',
    j.`memoParams` = JSON_OBJECT('reference', r.`reference`)
WHERE j.`sourceType` = 'EXPENSE_PAYMENT' AND j.`memoKey` IS NULL;

-- A claim paid out after approval says "Expense paid"; one recorded as
-- already paid (or a legacy claim) was accrued and paid in the one entry.
UPDATE `JournalEntry` j
  JOIN `Expense` e ON e.`id` = j.`sourceId`
SET j.`memoKey` = IF(j.`memo` LIKE 'Expense paid: %', 'expensePaid', 'expense'),
    j.`memoParams` = JSON_OBJECT('description', e.`description`)
WHERE j.`sourceType` = 'EXPENSE_PAYMENT' AND j.`memoKey` IS NULL;

UPDATE `JournalEntry` j
  JOIN `SupplierBill` b ON b.`id` = j.`sourceId`
  JOIN `Supplier` s ON s.`id` = b.`supplierId`
SET j.`memoKey` = 'supplierBill',
    j.`memoParams` = JSON_OBJECT(
      'reference', b.`reference`,
      'supplier', s.`name`,
      'supplierInvoiceNo', b.`supplierInvoiceNo`
    )
WHERE j.`sourceType` = 'SUPPLIER_BILL' AND j.`memoKey` IS NULL;

UPDATE `JournalEntry` j
  JOIN `SupplierPayment` sp ON sp.`id` = j.`sourceId`
  JOIN `Supplier` s ON s.`id` = sp.`supplierId`
SET j.`memoKey` = 'supplierPayment',
    j.`memoParams` = JSON_OBJECT('reference', sp.`reference`, 'supplier', s.`name`)
WHERE j.`sourceType` = 'SUPPLIER_PAYMENT' AND j.`memoKey` IS NULL;

UPDATE `JournalEntry` j
  JOIN `TreasuryAccount` t ON t.`id` = j.`sourceId`
SET j.`memoKey` = 'openingBalance',
    j.`memoParams` = JSON_OBJECT('account', t.`name`)
WHERE j.`sourceType` = 'OPENING_BALANCE' AND j.`memoKey` IS NULL;

-- Only the generated wording: a transfer posted with its own note keeps it.
UPDATE `JournalEntry` j
SET j.`memoKey` = 'transfer',
    j.`memoParams` = JSON_OBJECT(
      'from', SUBSTRING_INDEX(SUBSTRING(j.`memo`, 10), ' → ', 1),
      'to', SUBSTRING(j.`memo`, LOCATE(' → ', j.`memo`) + 3)
    )
WHERE j.`sourceType` = 'TREASURY_TRANSFER' AND j.`memoKey` IS NULL
  AND j.`memo` LIKE 'Transfer % → %';

UPDATE `JournalEntry` j
  JOIN `JournalEntry` o ON o.`id` = j.`reversalOfId`
SET j.`memoKey` = 'reversal',
    j.`memoParams` = JSON_OBJECT(
      'reference', o.`reference`,
      'reason', SUBSTRING(j.`memo`, CHAR_LENGTH(o.`reference`) + 15)
    )
WHERE j.`sourceType` = 'REVERSAL' AND j.`memoKey` IS NULL
  AND j.`memo` LIKE CONCAT('Reversal of ', o.`reference`, ': %');
