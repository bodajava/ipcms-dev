<?php
declare(strict_types=1);

namespace Ipcms\Support;

/**
 * Exact decimal arithmetic on numeric strings (bcmath), for money and
 * quantities. The Node API used Prisma.Decimal; a value here is a plain string
 * such as "12000.5", which is also what the JSON carries.
 */
final class Dec
{
    private const SCALE = 12;

    /** Canonical form: no trailing zeros, no "-0", no exponent. "12.50" -> "12.5". */
    public static function norm(null|string|int|float $v): string
    {
        if ($v === null || $v === '') return '0';
        if (is_float($v)) $v = rtrim(rtrim(sprintf('%.12F', $v), '0'), '.');
        $v = trim((string)$v);
        if (stripos($v, 'e') !== false) $v = sprintf('%.12F', (float)$v);
        if (!preg_match('/^-?\d*\.?\d*$/', $v) || $v === '' || $v === '-' || $v === '.') return '0';
        $neg = $v[0] === '-';
        $v = ltrim($v, '-');
        if (str_contains($v, '.')) {
            $v = rtrim(rtrim($v, '0'), '.');
        }
        $v = ltrim($v, '0');
        if ($v === '' || $v[0] === '.') $v = '0' . $v;
        if ($v === '0') return '0';
        return ($neg ? '-' : '') . $v;
    }

    public static function add(null|string|int|float $a, null|string|int|float $b): string
    {
        return self::norm(bcadd(self::norm($a), self::norm($b), self::SCALE));
    }

    public static function sub(null|string|int|float $a, null|string|int|float $b): string
    {
        return self::norm(bcsub(self::norm($a), self::norm($b), self::SCALE));
    }

    public static function mul(null|string|int|float $a, null|string|int|float $b): string
    {
        return self::norm(bcmul(self::norm($a), self::norm($b), self::SCALE));
    }

    public static function div(null|string|int|float $a, null|string|int|float $b): string
    {
        $d = self::norm($b);
        if ($d === '0') return '0';
        return self::norm(bcdiv(self::norm($a), $d, self::SCALE));
    }

    public static function cmp(null|string|int|float $a, null|string|int|float $b): int
    {
        return bccomp(self::norm($a), self::norm($b), self::SCALE);
    }

    public static function lt($a, $b): bool { return self::cmp($a, $b) < 0; }
    public static function lte($a, $b): bool { return self::cmp($a, $b) <= 0; }
    public static function gt($a, $b): bool { return self::cmp($a, $b) > 0; }
    public static function gte($a, $b): bool { return self::cmp($a, $b) >= 0; }
    public static function eq($a, $b): bool { return self::cmp($a, $b) === 0; }
    public static function isZero($a): bool { return self::cmp($a, 0) === 0; }
    public static function neg($a): string { return self::mul($a, -1); }
    public static function abs($a): string { return self::cmp($a, 0) < 0 ? self::neg($a) : self::norm($a); }
    public static function min($a, $b): string { return self::cmp($a, $b) <= 0 ? self::norm($a) : self::norm($b); }
    public static function max($a, $b): string { return self::cmp($a, $b) >= 0 ? self::norm($a) : self::norm($b); }

    /** Rounds half away from zero (decimal.js ROUND_HALF_UP) to $places. */
    public static function round(null|string|int|float $v, int $places = 2): string
    {
        $v = self::norm(bcadd(self::norm($v), '0', self::SCALE));
        $neg = str_starts_with($v, '-');
        $abs = ltrim($v, '-');
        $half = '0.' . str_repeat('0', $places) . '5';
        $abs = bcadd($abs, $places === 0 ? '0.5' : $half, $places + 1);
        $abs = bcadd($abs, '0', $places); // truncates
        $out = self::norm($abs);
        return $neg && $out !== '0' ? '-' . $out : $out;
    }

    public static function sum(iterable $values): string
    {
        $t = '0';
        foreach ($values as $v) $t = self::add($t, $v);
        return $t;
    }

    /** Fixed 2-place string for display-style output ("1234.50"). */
    public static function fixed(null|string|int|float $v, int $places = 2): string
    {
        return bcadd(self::norm(self::round($v, $places)), '0', $places);
    }
}
