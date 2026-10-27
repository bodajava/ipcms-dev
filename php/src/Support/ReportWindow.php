<?php
declare(strict_types=1);

namespace Ipcms\Support;

/** common/date-range.ts reportWindow(): an instant window for reports and KPIs. */
final class ReportWindow
{
    /** @return array{start:\DateTimeImmutable,end:\DateTimeImmutable} */
    public static function of(?string $from = null, ?string $to = null, int $defaultDays = 90, int $maxDays = 366): array
    {
        ['start' => $start, 'end' => $end] = Accounting::dayWindow($from, $to, $defaultDays);
        $capped = Accounting::daysBetween($start, $end) > $maxDays ? Accounting::addDays($end, -$maxDays) : $start;
        $safeStart = $capped > $end ? $end : $capped;
        return ['start' => $safeStart, 'end' => Accounting::addDays($end, 1)->modify('-1 millisecond')];
    }

    /** JS Math.round for the positive numbers used in ratios (half rounds up). */
    public static function round(float $x): float
    {
        return floor($x + 0.5);
    }

    /** A float as JSON would carry a JS number: whole values become ints. */
    public static function num(float $x): int|float
    {
        return floor($x) == $x && abs($x) < 1e15 ? (int)$x : $x;
    }
}
