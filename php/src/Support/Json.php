<?php
declare(strict_types=1);

namespace Ipcms\Support;

/** JSON encoding that matches what Node's JSON.stringify produced for the same values. */
final class Json
{
    public static function encode(mixed $data): string
    {
        $json = json_encode(self::normalise($data), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        return $json === false ? 'null' : $json;
    }

    /** Dates become ISO-8601 UTC strings; NaN/INF become null. */
    public static function normalise(mixed $v): mixed
    {
        if ($v instanceof \DateTimeInterface) {
            return \DateTimeImmutable::createFromInterface($v)->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
        }
        if (is_array($v)) {
            $out = [];
            foreach ($v as $k => $x) $out[$k] = self::normalise($x);
            return $out;
        }
        if ($v instanceof \stdClass) {
            $out = new \stdClass();
            foreach ((array)$v as $k => $x) $out->$k = self::normalise($x);
            return $out;
        }
        if ($v instanceof \JsonSerializable) return self::normalise($v->jsonSerialize());
        if (is_float($v) && !is_finite($v)) return null;
        return $v;
    }
}
