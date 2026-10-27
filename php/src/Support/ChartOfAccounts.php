<?php
declare(strict_types=1);

namespace Ipcms\Support;

use Ipcms\Orm\Orm;

/**
 * The default bilingual chart of accounts and the main cash box
 * (finance/chart-of-accounts.ts). The Node API created whatever was missing
 * when it booted; here bin/cron.php does, and Ledger does on the first posting
 * that finds the chart empty, so a database made by `prisma migrate deploy`
 * alone still has somewhere to post to.
 *
 * Posting rules look accounts up by systemKey, never by code, so an accountant
 * can renumber the chart freely.
 */
final class ChartOfAccounts
{
    /**
     * Parents come before their children; ensure() relies on it.
     *
     * [code, nameAr, nameEn, type, parent code, postable, systemKey]
     */
    public const DEFAULT = [
        ['1000', 'الأصول', 'Assets', 'ASSET', null, false, null],
        ['1100', 'النقدية', 'Cash', 'ASSET', '1000', false, 'CASH_HEADER'],
        ['1110', 'الخزينة الرئيسية', 'Main cash box', 'ASSET', '1100', true, 'CASH_DEFAULT'],
        ['1150', 'البنوك', 'Banks', 'ASSET', '1000', false, 'BANK_HEADER'],
        ['1200', 'العملاء (ذمم مدينة)', 'Accounts receivable', 'ASSET', '1000', true, 'AR'],
        ['1300', 'المخزون', 'Inventory', 'ASSET', '1000', true, 'INVENTORY'],
        ['1400', 'ضريبة القيمة المضافة - مدخلات', 'VAT input', 'ASSET', '1000', true, 'VAT_INPUT'],
        ['1500', 'السيارات والمعدات', 'Vehicles & equipment', 'ASSET', '1000', true, null],
        ['2000', 'الالتزامات', 'Liabilities', 'LIABILITY', null, false, null],
        ['2100', 'الموردون (ذمم دائنة)', 'Accounts payable', 'LIABILITY', '2000', true, 'AP'],
        ['2150', 'مصروفات مستحقة للموظفين', 'Expense claims payable', 'LIABILITY', '2000', true, 'EXPENSE_CLAIMS'],
        ['2160', 'استقطاعات رواتب مستحقة', 'Payroll deductions payable', 'LIABILITY', '2000', true, 'PAYROLL_WITHHOLDINGS'],
        ['2200', 'ضريبة القيمة المضافة - مخرجات', 'VAT output', 'LIABILITY', '2000', true, 'VAT_OUTPUT'],
        ['3000', 'حقوق الملكية', 'Equity', 'EQUITY', null, false, null],
        ['3100', 'رأس المال', 'Capital', 'EQUITY', '3000', true, null],
        ['3200', 'الأرباح المحتجزة', 'Retained earnings', 'EQUITY', '3000', true, 'RETAINED_EARNINGS'],
        ['3900', 'أرصدة افتتاحية', 'Opening balance equity', 'EQUITY', '3000', true, 'OPENING_BALANCE'],
        ['4000', 'الإيرادات', 'Income', 'INCOME', null, false, null],
        ['4100', 'إيرادات الخدمات', 'Service revenue', 'INCOME', '4000', true, 'REVENUE_SERVICES'],
        ['4900', 'إيرادات أخرى', 'Other income', 'INCOME', '4000', true, null],
        ['5000', 'المصروفات', 'Expenses', 'EXPENSE', null, false, null],
        ['5100', 'مشتريات مواد ومبيدات', 'Materials & pesticides purchases', 'EXPENSE', '5000', true, 'PURCHASES_MATERIALS'],
        ['5200', 'وقود', 'Fuel', 'EXPENSE', '5000', true, 'EXPENSE_FUEL'],
        ['5210', 'صيانة السيارات', 'Vehicle maintenance', 'EXPENSE', '5000', true, 'EXPENSE_VEHICLE'],
        ['5220', 'معدات', 'Equipment', 'EXPENSE', '5000', true, 'EXPENSE_EQUIPMENT'],
        ['5300', 'رواتب وأجور', 'Salaries', 'EXPENSE', '5000', true, 'EXPENSE_SALARIES'],
        ['5400', 'إيجارات', 'Rent', 'EXPENSE', '5000', true, 'EXPENSE_RENT'],
        ['5500', 'مرافق', 'Utilities', 'EXPENSE', '5000', true, 'EXPENSE_UTILITIES'],
        ['5600', 'تراخيص', 'Licences', 'EXPENSE', '5000', true, 'EXPENSE_LICENCES'],
        ['5700', 'تسويق وإعلان', 'Marketing & advertising', 'EXPENSE', '5000', true, 'EXPENSE_MARKETING'],
        ['5900', 'مصروفات أخرى', 'Other expenses', 'EXPENSE', '5000', true, 'EXPENSE_OTHER'],
        ['5950', 'مصروفات بنكية', 'Bank charges', 'EXPENSE', '5000', true, null],
    ];

    /** The cash box that customer payments land in when none is named. */
    public const CASH_BOX = ['code' => 'CASH-MAIN', 'name' => 'الخزينة الرئيسية / Main cash box', 'kind' => 'CASH'];

    /**
     * Creates whatever part of the default chart is missing, and the main cash box. Idempotent and
     * additive: an account that exists, matched by its systemKey first and then by code, is left
     * exactly as the accountant made it. Returns how many ledger accounts were created.
     */
    public static function ensure(Orm $orm): int
    {
        $existing = $orm->ledgerAccount->findMany(['select' => ['id' => true, 'code' => true, 'systemKey' => true]]);
        $byCode = [];
        $byKey = [];
        foreach ($existing as $a) {
            $byCode[$a['code']] = $a['id'];
            if ($a['systemKey'] !== null) $byKey[$a['systemKey']] = $a['id'];
        }
        // An entry's code resolves to the id of whichever account plays its part.
        $idFor = [];
        $created = 0;
        foreach (self::DEFAULT as [$code, $nameAr, $nameEn, $type, $parent, $postable, $systemKey]) {
            $found = ($systemKey !== null ? ($byKey[$systemKey] ?? null) : null) ?? ($byCode[$code] ?? null);
            if ($found !== null) {
                $idFor[$code] = $found;
                continue;
            }
            $account = $orm->ledgerAccount->create(['data' => [
                'code' => $code, 'nameAr' => $nameAr, 'nameEn' => $nameEn, 'type' => $type, 'isPostable' => $postable,
                'systemKey' => $systemKey, 'parentId' => $parent !== null ? ($idFor[$parent] ?? null) : null,
            ]]);
            $idFor[$code] = $account['id'];
            $created++;
        }

        $cashLedgerId = $idFor['1110'];
        $box = $orm->treasuryAccount->findFirst(['where' => ['OR' => [['code' => self::CASH_BOX['code']], ['ledgerAccountId' => $cashLedgerId]]]]);
        if (!$box) $orm->treasuryAccount->create(['data' => self::CASH_BOX + ['ledgerAccountId' => $cashLedgerId]]);
        return $created;
    }
}
