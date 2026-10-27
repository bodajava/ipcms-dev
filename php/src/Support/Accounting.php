<?php
declare(strict_types=1);

namespace Ipcms\Support;

use Ipcms\Orm\Orm;

/**
 * Accounting dates (common/date-range.ts): a journal belongs to a calendar day
 * in the company's time zone, stored as midnight UTC of that day.
 */
final class Accounting
{
    private const DAY = 86400;

    public static function zone(): \DateTimeZone
    {
        try {
            return new \DateTimeZone(Env::get('COMPANY_TZ', 'Africa/Cairo') ?: 'Africa/Cairo');
        } catch (\Throwable) {
            return new \DateTimeZone('Africa/Cairo');
        }
    }

    /** A JS-style `new Date(string)`: null when unparseable. */
    public static function parse(?string $s): ?\DateTimeImmutable
    {
        if ($s === null || $s === '') return null;
        try {
            return new \DateTimeImmutable($s, Orm::utc());
        } catch (\Throwable) {
            return null;
        }
    }

    /** Midnight UTC of the calendar day $value falls on in the company time zone. */
    public static function date(null|string|\DateTimeInterface $value = null): \DateTimeImmutable
    {
        if (is_string($value) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) {
            return new \DateTimeImmutable($value . ' 00:00:00', Orm::utc());
        }
        $d = is_string($value) ? self::parse($value) : $value;
        if ($d === null) $d = Orm::now();
        $day = \DateTimeImmutable::createFromInterface($d)->setTimezone(self::zone())->format('Y-m-d');
        return new \DateTimeImmutable($day . ' 00:00:00', Orm::utc());
    }

    public static function daysBetween(\DateTimeInterface $a, \DateTimeInterface $b): int
    {
        return (int)round(($b->getTimestamp() - $a->getTimestamp()) / self::DAY);
    }

    public static function addDays(\DateTimeInterface $d, int $days): \DateTimeImmutable
    {
        return \DateTimeImmutable::createFromInterface($d)->modify(($days >= 0 ? '+' : '') . $days . ' days');
    }

    /** @return array{start:\DateTimeImmutable,end:\DateTimeImmutable} an inclusive window of accounting dates */
    public static function dayWindow(?string $from = null, ?string $to = null, int $defaultDays = 30): array
    {
        $parse = fn (?string $s) => self::parse($s) !== null ? self::date($s) : null;
        $end = $parse($to) ?? self::date();
        $start = $parse($from) ?? self::addDays($end, -$defaultDays);
        return ['start' => $start, 'end' => $end];
    }

    public static function monthStart(?\DateTimeInterface $d = null): \DateTimeImmutable
    {
        $d = $d ?? self::date();
        return new \DateTimeImmutable($d->format('Y-m') . '-01 00:00:00', Orm::utc());
    }

    /** YYYY-MM-DD of the UTC date. */
    public static function iso(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(Orm::utc())->format('Y-m-d');
    }

    /** Date.toISOString() */
    public static function isoInstant(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(Orm::utc())->format('Y-m-d\TH:i:s.v\Z');
    }
}
