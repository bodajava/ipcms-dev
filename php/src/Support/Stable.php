<?php
declare(strict_types=1);

namespace Ipcms\Support;

/**
 * JSON with sorted keys, so the same content always hashes the same. It must
 * stay byte-for-byte identical to the Node `stableStringify` (signatures hashed
 * by the Node API are verified here), including how numbers and dates print.
 */
final class Stable
{
    public static function stringify(mixed $v): string
    {
        if ($v === null) return 'null';
        if ($v instanceof \DateTimeInterface) return self::str(Json::normalise($v));
        if (is_bool($v)) return $v ? 'true' : 'false';
        if (is_int($v)) return (string)$v;
        if (is_float($v)) return self::num($v);
        if (is_string($v)) return self::str($v);
        if (is_array($v)) {
            if (array_is_list($v)) return '[' . implode(',', array_map([self::class, 'stringify'], $v)) . ']';
            ksort($v, SORT_STRING);
            $parts = [];
            foreach ($v as $k => $x) $parts[] = self::str((string)$k) . ':' . self::stringify($x);
            return '{' . implode(',', $parts) . '}';
        }
        return self::str((string)$v);
    }

    private static function str(string $s): string
    {
        return json_encode($s, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS);
    }

    /** JavaScript's Number -> string for the values that occur here. */
    private static function num(float $f): string
    {
        if ($f == (int)$f && abs($f) < 1e15) return (string)(int)$f;
        return rtrim(rtrim(sprintf('%.15G', $f), '0'), '.');
    }
}
