<?php
declare(strict_types=1);

namespace Ipcms\Support;

use Ipcms\Orm\Orm;

/**
 * "Local" calendar boundaries. The Node API computed these in the server's own
 * time zone; here that is the TZ setting (default UTC, which is what shared
 * hosts run), so a deployment sets TZ in .env to get the same days.
 */
final class Clock
{
    public static function zone(): \DateTimeZone
    {
        return new \DateTimeZone(Env::get('TZ', 'UTC') ?: 'UTC');
    }

    /** Midnight (in the local zone) of the local day that contains $at, as a UTC instant. */
    public static function startOfDay(\DateTimeInterface $at): \DateTimeImmutable
    {
        $local = \DateTimeImmutable::createFromInterface($at)->setTimezone(self::zone());
        return $local->setTime(0, 0, 0)->setTimezone(Orm::utc());
    }

    public static function addDays(\DateTimeInterface $d, int $days): \DateTimeImmutable
    {
        return \DateTimeImmutable::createFromInterface($d)->modify(($days >= 0 ? '+' : '') . $days . ' days');
    }

    public static function parse(string $iso): \DateTimeImmutable
    {
        return new \DateTimeImmutable($iso, Orm::utc());
    }

    /** "YYYY-MM-DD" of the UTC date, as Date.toISOString().slice(0, 10). */
    public static function isoDate(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(Orm::utc())->format('Y-m-d');
    }
}
