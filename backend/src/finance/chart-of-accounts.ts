import type { PrismaClient } from '../../generated/prisma/client';
import {
  ExpenseCategory,
  LedgerAccountType,
  TreasuryAccountKind,
} from '../../generated/prisma/enums';

/**
 * The default bilingual chart of accounts (دليل الحسابات).
 *
 * Plain TypeScript with no Nest imports, so the seeds can load it too. Posting
 * rules never look an account up by its code: they use the systemKey, so an
 * accountant can renumber or rename the chart without breaking a single
 * invoice. Codes are only the starting layout.
 */
export const SYSTEM_KEYS = {
  CASH_HEADER: 'CASH_HEADER',
  BANK_HEADER: 'BANK_HEADER',
  CASH_DEFAULT: 'CASH_DEFAULT',
  AR: 'AR',
  INVENTORY: 'INVENTORY',
  VAT_INPUT: 'VAT_INPUT',
  AP: 'AP',
  EXPENSE_CLAIMS: 'EXPENSE_CLAIMS',
  PAYROLL_WITHHOLDINGS: 'PAYROLL_WITHHOLDINGS',
  VAT_OUTPUT: 'VAT_OUTPUT',
  RETAINED_EARNINGS: 'RETAINED_EARNINGS',
  OPENING_BALANCE: 'OPENING_BALANCE',
  REVENUE_SERVICES: 'REVENUE_SERVICES',
  PURCHASES_MATERIALS: 'PURCHASES_MATERIALS',
  EXPENSE_FUEL: 'EXPENSE_FUEL',
  EXPENSE_VEHICLE: 'EXPENSE_VEHICLE',
  EXPENSE_EQUIPMENT: 'EXPENSE_EQUIPMENT',
  EXPENSE_SALARIES: 'EXPENSE_SALARIES',
  EXPENSE_RENT: 'EXPENSE_RENT',
  EXPENSE_UTILITIES: 'EXPENSE_UTILITIES',
  EXPENSE_LICENCES: 'EXPENSE_LICENCES',
  EXPENSE_MARKETING: 'EXPENSE_MARKETING',
  EXPENSE_OTHER: 'EXPENSE_OTHER',
} as const;

export type SystemKey = (typeof SYSTEM_KEYS)[keyof typeof SYSTEM_KEYS];

/**
 * Control accounts whose balance must always equal the sum of their
 * sub-ledger (invoices, bills). A manual journal may not touch them, or the
 * aging report and the balance sheet would stop agreeing.
 */
export const CONTROL_ACCOUNTS: ReadonlySet<string> = new Set([
  SYSTEM_KEYS.AR,
  SYSTEM_KEYS.AP,
]);

export interface ChartEntry {
  code: string;
  nameAr: string;
  nameEn: string;
  type: LedgerAccountType;
  parent?: string;
  isPostable?: boolean;
  systemKey?: SystemKey;
}

const { ASSET, LIABILITY, EQUITY, INCOME, EXPENSE } = LedgerAccountType;
const K = SYSTEM_KEYS;

// Parents come before their children; ensureChartOfAccounts relies on it.
export const DEFAULT_CHART: readonly ChartEntry[] = [
  {
    code: '1000',
    nameAr: 'الأصول',
    nameEn: 'Assets',
    type: ASSET,
    isPostable: false,
  },
  {
    code: '1100',
    nameAr: 'النقدية',
    nameEn: 'Cash',
    type: ASSET,
    parent: '1000',
    isPostable: false,
    systemKey: K.CASH_HEADER,
  },
  {
    code: '1110',
    nameAr: 'الخزينة الرئيسية',
    nameEn: 'Main cash box',
    type: ASSET,
    parent: '1100',
    systemKey: K.CASH_DEFAULT,
  },
  {
    code: '1150',
    nameAr: 'البنوك',
    nameEn: 'Banks',
    type: ASSET,
    parent: '1000',
    isPostable: false,
    systemKey: K.BANK_HEADER,
  },
  {
    code: '1200',
    nameAr: 'العملاء (ذمم مدينة)',
    nameEn: 'Accounts receivable',
    type: ASSET,
    parent: '1000',
    systemKey: K.AR,
  },
  {
    code: '1300',
    nameAr: 'المخزون',
    nameEn: 'Inventory',
    type: ASSET,
    parent: '1000',
    systemKey: K.INVENTORY,
  },
  {
    code: '1400',
    nameAr: 'ضريبة القيمة المضافة - مدخلات',
    nameEn: 'VAT input',
    type: ASSET,
    parent: '1000',
    systemKey: K.VAT_INPUT,
  },
  {
    code: '1500',
    nameAr: 'السيارات والمعدات',
    nameEn: 'Vehicles & equipment',
    type: ASSET,
    parent: '1000',
  },
  {
    code: '2000',
    nameAr: 'الالتزامات',
    nameEn: 'Liabilities',
    type: LIABILITY,
    isPostable: false,
  },
  {
    code: '2100',
    nameAr: 'الموردون (ذمم دائنة)',
    nameEn: 'Accounts payable',
    type: LIABILITY,
    parent: '2000',
    systemKey: K.AP,
  },
  {
    code: '2150',
    nameAr: 'مصروفات مستحقة للموظفين',
    nameEn: 'Expense claims payable',
    type: LIABILITY,
    parent: '2000',
    systemKey: K.EXPENSE_CLAIMS,
  },
  {
    // What payroll kept back from salaries (loan instalments, insurance
    // shares) and still owes to whoever it was withheld for.
    code: '2160',
    nameAr: 'استقطاعات رواتب مستحقة',
    nameEn: 'Payroll deductions payable',
    type: LIABILITY,
    parent: '2000',
    systemKey: K.PAYROLL_WITHHOLDINGS,
  },
  {
    code: '2200',
    nameAr: 'ضريبة القيمة المضافة - مخرجات',
    nameEn: 'VAT output',
    type: LIABILITY,
    parent: '2000',
    systemKey: K.VAT_OUTPUT,
  },
  {
    code: '3000',
    nameAr: 'حقوق الملكية',
    nameEn: 'Equity',
    type: EQUITY,
    isPostable: false,
  },
  {
    code: '3100',
    nameAr: 'رأس المال',
    nameEn: 'Capital',
    type: EQUITY,
    parent: '3000',
  },
  {
    code: '3200',
    nameAr: 'الأرباح المحتجزة',
    nameEn: 'Retained earnings',
    type: EQUITY,
    parent: '3000',
    systemKey: K.RETAINED_EARNINGS,
  },
  {
    code: '3900',
    nameAr: 'أرصدة افتتاحية',
    nameEn: 'Opening balance equity',
    type: EQUITY,
    parent: '3000',
    systemKey: K.OPENING_BALANCE,
  },
  {
    code: '4000',
    nameAr: 'الإيرادات',
    nameEn: 'Income',
    type: INCOME,
    isPostable: false,
  },
  {
    code: '4100',
    nameAr: 'إيرادات الخدمات',
    nameEn: 'Service revenue',
    type: INCOME,
    parent: '4000',
    systemKey: K.REVENUE_SERVICES,
  },
  {
    code: '4900',
    nameAr: 'إيرادات أخرى',
    nameEn: 'Other income',
    type: INCOME,
    parent: '4000',
  },
  {
    code: '5000',
    nameAr: 'المصروفات',
    nameEn: 'Expenses',
    type: EXPENSE,
    isPostable: false,
  },
  {
    code: '5100',
    nameAr: 'مشتريات مواد ومبيدات',
    nameEn: 'Materials & pesticides purchases',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.PURCHASES_MATERIALS,
  },
  {
    code: '5200',
    nameAr: 'وقود',
    nameEn: 'Fuel',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_FUEL,
  },
  {
    code: '5210',
    nameAr: 'صيانة السيارات',
    nameEn: 'Vehicle maintenance',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_VEHICLE,
  },
  {
    code: '5220',
    nameAr: 'معدات',
    nameEn: 'Equipment',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_EQUIPMENT,
  },
  {
    code: '5300',
    nameAr: 'رواتب وأجور',
    nameEn: 'Salaries',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_SALARIES,
  },
  {
    code: '5400',
    nameAr: 'إيجارات',
    nameEn: 'Rent',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_RENT,
  },
  {
    code: '5500',
    nameAr: 'مرافق',
    nameEn: 'Utilities',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_UTILITIES,
  },
  {
    code: '5600',
    nameAr: 'تراخيص',
    nameEn: 'Licences',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_LICENCES,
  },
  {
    code: '5700',
    nameAr: 'تسويق وإعلان',
    nameEn: 'Marketing & advertising',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_MARKETING,
  },
  {
    code: '5900',
    nameAr: 'مصروفات أخرى',
    nameEn: 'Other expenses',
    type: EXPENSE,
    parent: '5000',
    systemKey: K.EXPENSE_OTHER,
  },
  {
    code: '5950',
    nameAr: 'مصروفات بنكية',
    nameEn: 'Bank charges',
    type: EXPENSE,
    parent: '5000',
  },
];

/** Where an approved expense of each category is charged by default. */
export const EXPENSE_CATEGORY_ACCOUNT: Record<ExpenseCategory, SystemKey> = {
  FUEL: K.EXPENSE_FUEL,
  VEHICLE_MAINTENANCE: K.EXPENSE_VEHICLE,
  EQUIPMENT: K.EXPENSE_EQUIPMENT,
  MATERIALS_PURCHASE: K.PURCHASES_MATERIALS,
  SALARIES: K.EXPENSE_SALARIES,
  RENT: K.EXPENSE_RENT,
  UTILITIES: K.EXPENSE_UTILITIES,
  LICENCES: K.EXPENSE_LICENCES,
  MARKETING: K.EXPENSE_MARKETING,
  OTHER: K.EXPENSE_OTHER,
};

/** The cash box that customer payments land in when none is named. */
export const DEFAULT_CASH_BOX = {
  code: 'CASH-MAIN',
  name: 'الخزينة الرئيسية / Main cash box',
  kind: TreasuryAccountKind.CASH,
};

type ChartClient = Pick<PrismaClient, 'ledgerAccount' | 'treasuryAccount'>;

/**
 * Creates whatever part of the default chart is missing, and the main cash
 * box. Idempotent and additive: an account that exists — matched by its
 * systemKey first, then by code — is left exactly as the accountant made it.
 * Called on boot and by the seeds, so a fresh install always has somewhere
 * to post to.
 */
export async function ensureChartOfAccounts(prisma: ChartClient) {
  const existing = await prisma.ledgerAccount.findMany({
    select: { id: true, code: true, systemKey: true },
  });
  const byCode = new Map(existing.map((a) => [a.code, a.id]));
  const byKey = new Map(
    existing.filter((a) => a.systemKey).map((a) => [a.systemKey!, a.id]),
  );
  // An entry's code resolves to the id of whichever account plays its part.
  const idFor = new Map<string, string>();
  let created = 0;

  for (const entry of DEFAULT_CHART) {
    const found =
      (entry.systemKey && byKey.get(entry.systemKey)) || byCode.get(entry.code);
    if (found) {
      idFor.set(entry.code, found);
      continue;
    }
    const account = await prisma.ledgerAccount.create({
      data: {
        code: entry.code,
        nameAr: entry.nameAr,
        nameEn: entry.nameEn,
        type: entry.type,
        isPostable: entry.isPostable ?? true,
        systemKey: entry.systemKey,
        parentId: entry.parent ? idFor.get(entry.parent) : undefined,
      },
    });
    idFor.set(entry.code, account.id);
    created++;
  }

  const cashLedgerId = idFor.get('1110')!;
  const box = await prisma.treasuryAccount.findFirst({
    where: {
      OR: [{ code: DEFAULT_CASH_BOX.code }, { ledgerAccountId: cashLedgerId }],
    },
  });
  if (!box) {
    await prisma.treasuryAccount.create({
      data: { ...DEFAULT_CASH_BOX, ledgerAccountId: cashLedgerId },
    });
  }
  return { created };
}
