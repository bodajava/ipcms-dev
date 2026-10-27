<?php
declare(strict_types=1);

namespace Ipcms\Support;

use Ipcms\Orm\Orm;

/**
 * Calendar arithmetic for leave, payroll and attendance (port of hr/hr-dates.ts):
 * every HR date is a calendar day stored as midnight UTC.
 */
final class HrDates
{
    public const DAY = 86400;
    public const MAX_SPAN_DAYS = 366;

    /** Midnight UTC of the given day: 'YYYY-MM-DD' names it directly, anything else is reduced to its UTC day. */
    public static function dayOf(string|\DateTimeInterface $v): \DateTimeImmutable
    {
        if (is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) return new \DateTimeImmutable($v . ' 00:00:00', Orm::utc());
        $d = is_string($v) ? new \DateTimeImmutable($v, Orm::utc()) : \DateTimeImmutable::createFromInterface($v);
        return $d->setTimezone(Orm::utc())->setTime(0, 0, 0);
    }

    public static function isoDay(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(Orm::utc())->format('Y-m-d');
    }

    public static function addDays(\DateTimeInterface $d, int $days): \DateTimeImmutable
    {
        return \DateTimeImmutable::createFromInterface($d)->modify(($days >= 0 ? '+' : '') . $days . ' days');
    }

    public static function daysInMonth(int $year, int $month): int
    {
        return (int)(new \DateTimeImmutable(sprintf('%04d-%02d-01', $year, $month), Orm::utc()))->format('t');
    }

    /** @return array{start:\DateTimeImmutable,end:\DateTimeImmutable} */
    public static function monthBounds(int $year, int $month): array
    {
        return [
            'start' => new \DateTimeImmutable(sprintf('%04d-%02d-01 00:00:00', $year, $month), Orm::utc()),
            'end' => new \DateTimeImmutable(sprintf('%04d-%02d-%02d 00:00:00', $year, $month, self::daysInMonth($year, $month)), Orm::utc()),
        ];
    }

    public static function calendarDays(\DateTimeInterface $start, \DateTimeInterface $end): int
    {
        return max(0, (int)round(($end->getTimestamp() - $start->getTimestamp()) / self::DAY) + 1);
    }

    /** @return array{start:\DateTimeImmutable,end:\DateTimeImmutable}|null */
    public static function overlap(array $a, array $b): ?array
    {
        $start = $a['start'] > $b['start'] ? $a['start'] : $b['start'];
        $end = $a['end'] < $b['end'] ? $a['end'] : $b['end'];
        return $start > $end ? null : ['start' => $start, 'end' => $end];
    }

    /**
     * Working days in [start, end]: neither a weekly rest day (0 = Sunday) nor a public holiday.
     *
     * @param list<int> $restDays
     * @param list<\DateTimeInterface> $holidays
     * @return list<\DateTimeImmutable>
     */
    public static function workingDays(\DateTimeInterface $start, \DateTimeInterface $end, array $restDays, array $holidays = []): array
    {
        $off = [];
        foreach ($holidays as $h) $off[self::isoDay(self::dayOf($h))] = true;
        $days = [];
        $cursor = self::dayOf($start);
        $last = self::dayOf($end);
        for ($i = 0; $cursor <= $last && $i < self::MAX_SPAN_DAYS; $i++) {
            if (!in_array((int)$cursor->format('w'), $restDays, true) && !isset($off[self::isoDay($cursor)])) $days[] = $cursor;
            $cursor = self::addDays($cursor, 1);
        }
        return $days;
    }

    /** @return list<int> Weekly rest days as stored in CompanySettings, Friday when unset. */
    public static function restDaysFrom(mixed $value): array
    {
        if (!is_array($value)) return [5];
        $days = array_values(array_filter($value, fn ($v) => is_int($v) && $v >= 0 && $v <= 6));
        return count($days) === count($value) ? $days : [5];
    }

    /** A JS-style number: whole floats become ints so JSON matches Node. */
    public static function jsNumber(int|float $n): int|float
    {
        return is_float($n) && floor($n) === $n && abs($n) < 1e15 ? (int)$n : $n;
    }
}
