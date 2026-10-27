<?php
declare(strict_types=1);

namespace Ipcms\Support;

/**
 * One employee's month as a pure function (port of hr/payroll-calc.ts):
 * prorated basic and allowances, flat recurring deductions, unpaid leave and
 * (optionally) unexcused absence at basic/30 a day, and manual lines.
 */
final class PayrollCalc
{
    /** Decimal.js divides to 20 significant digits; 20 decimal places is the equivalent here. */
    private static function div20(string $a, string $b): string
    {
        return Dec::norm(bcdiv(Dec::norm($a), Dec::norm($b), 20));
    }

    private static function activeIn(array $c, array $month): bool
    {
        if (($c['isActive'] ?? true) === false) return false;
        if (!empty($c['startsOn']) && $c['startsOn'] > $month['end']) return false;
        if (!empty($c['endsOn']) && $c['endsOn'] < $month['start']) return false;
        return true;
    }

    /**
     * @param array{year:int,month:int,profile:array,components:list<array>,unpaidDays?:int|float,absentDays?:int,dockAbsence?:bool,manualLines?:list<array>} $in
     * @return array{paidDays:int,unpaidDays:string,grossPay:string,totalDeductions:string,netPay:string,lines:list<array>,warnings:list<string>}
     */
    public static function calculate(array $in): array
    {
        $month = HrDates::monthBounds($in['year'], $in['month']);
        $profile = $in['profile'];
        $employed = HrDates::overlap($month, ['start' => $profile['hireDate'], 'end' => $profile['terminationDate'] ?? $month['end']]);
        $paidDays = $employed ? HrDates::calendarDays($employed['start'], $employed['end']) : 0;
        $dim = HrDates::daysInMonth($in['year'], $in['month']);
        $factor = self::div20((string)$paidDays, (string)$dim);
        $basic = Dec::norm($profile['basicSalary']);
        $dailyRate = self::div20($basic, '30');

        $lines = [];
        $push = function (string $kind, string $source, string $label, string $amount) use (&$lines) {
            $rounded = Dec::round($amount, 2);
            if (Dec::isZero($rounded)) return;
            $lines[] = ['kind' => $kind, 'source' => $source, 'label' => $label, 'amount' => $rounded, 'order' => count($lines)];
        };

        $push('EARNING', 'BASIC', $paidDays < $dim ? "Basic salary ($paidDays days)" : 'Basic salary', Dec::mul($basic, $factor));

        $components = array_values(array_filter($in['components'], fn ($c) => self::activeIn($c, $month)));
        foreach ($components as $c) {
            if ($c['kind'] === 'ALLOWANCE') $push('EARNING', 'COMPONENT', $c['label'], Dec::mul($c['amount'], $factor));
        }
        $manual = $in['manualLines'] ?? [];
        foreach ($manual as $m) {
            if ($m['kind'] === 'EARNING') $push('EARNING', 'MANUAL', $m['label'], Dec::norm($m['amount']));
        }
        foreach ($components as $c) {
            if ($c['kind'] === 'DEDUCTION') $push('DEDUCTION', 'COMPONENT', $c['label'], Dec::norm($c['amount']));
        }
        $unpaid = max(0, $in['unpaidDays'] ?? 0);
        $push('DEDUCTION', 'UNPAID_LEAVE', 'Unpaid leave (' . HrDates::jsNumber($unpaid) . ' days)', Dec::mul($dailyRate, (string)$unpaid));
        $absent = !empty($in['dockAbsence']) ? max(0, $in['absentDays'] ?? 0) : 0;
        $push('DEDUCTION', 'ABSENCE', "Unexcused absence ($absent days)", Dec::mul($dailyRate, (string)$absent));
        foreach ($manual as $m) {
            if ($m['kind'] === 'DEDUCTION') $push('DEDUCTION', 'MANUAL', $m['label'], Dec::norm($m['amount']));
        }

        $sum = fn (string $kind) => Dec::sum(array_map(fn ($l) => $l['amount'], array_filter($lines, fn ($l) => $l['kind'] === $kind)));
        $gross = $sum('EARNING');
        $deductions = $sum('DEDUCTION');
        $net = Dec::sub($gross, $deductions);

        $warnings = [];
        if (Dec::isZero($basic)) $warnings[] = 'NO_SALARY';
        if (Dec::lt($net, 0)) $warnings[] = 'NEGATIVE_NET';
        if ($profile['status'] === 'SUSPENDED') $warnings[] = 'SUSPENDED';

        return [
            'paidDays' => $paidDays, 'unpaidDays' => Dec::norm((string)$unpaid), 'grossPay' => $gross,
            'totalDeductions' => $deductions, 'netPay' => $net, 'lines' => $lines, 'warnings' => $warnings,
        ];
    }

    /**
     * Totals over payslips and the split the ledger needs.
     *
     * @param list<array> $payslips each with grossPay, totalDeductions, netPay and optional lines
     * @return array{gross:string,deductions:string,net:string,docked:string,cost:string,withheld:string}
     */
    public static function totals(array $payslips): array
    {
        $gross = $deductions = $net = $docked = '0';
        foreach ($payslips as $p) {
            $gross = Dec::add($gross, $p['grossPay']);
            $deductions = Dec::add($deductions, $p['totalDeductions']);
            $net = Dec::add($net, $p['netPay']);
            foreach ($p['lines'] ?? [] as $l) {
                if ($l['kind'] === 'DEDUCTION' && in_array($l['source'], ['UNPAID_LEAVE', 'ABSENCE'], true)) $docked = Dec::add($docked, $l['amount']);
            }
        }
        return [
            'gross' => $gross, 'deductions' => $deductions, 'net' => $net, 'docked' => $docked,
            'cost' => Dec::sub($gross, $docked), 'withheld' => Dec::sub($deductions, $docked),
        ];
    }
}
