<?php
declare(strict_types=1);

namespace Ipcms\Http;

/**
 * Request validation in the spirit of class-validator with
 * `whitelist: true`: unknown keys are dropped, types are checked, and a failure
 * is a 400 whose `message` lists every problem.
 *
 * A rule is a spec string of `|`-separated tokens, or `[spec, ...nested]`:
 *
 *   'email'    => 'req|email'
 *   'pageSize' => 'opt|int|min:1|max:100'
 *   'role'     => 'req|enum:RoleName'
 *   'status'   => 'opt|in:A,B,C'
 *   'ids'      => ['opt|arr|min:1', 'of' => 'uuid']                 // array of scalars
 *   'lines'    => ['req|arr|min:1', 'of' => ['qty' => 'req|num']]   // array of objects
 *   'address'  => ['opt|obj', 'fields' => ['city' => 'req|string']]
 *
 * Presence: `req` (default) or `opt` (missing is fine; an explicit null is kept
 * as null so a PATCH can clear a value). Types: string int num dec bool date
 * uuid email arr obj any, `enum:Name`, `in:a,b`. Limits: `min:N`/`max:N` (value
 * for numbers, length for strings, count for arrays), `len:a,b`, `trim`.
 */
final class Validator
{
    private static ?array $enums = null;

    /**
     * @param array<string,mixed> $input
     * @param array<string,mixed> $rules
     * @return array<string,mixed> the validated, whitelisted values
     */
    public static function validate(array $input, array $rules): array
    {
        $errors = [];
        $out = self::object($input, $rules, '', $errors);
        if ($errors) throw HttpException::badRequest($errors);
        return $out;
    }

    /** @return array<string,mixed> */
    private static function object(mixed $input, array $rules, string $prefix, array &$errors): array
    {
        $out = [];
        $input = is_array($input) ? $input : [];
        foreach ($rules as $field => $rule) {
            $label = $prefix . $field;
            [$spec, $nested] = is_array($rule) ? [$rule[0], array_slice($rule, 1)] : [$rule, []];
            $tok = self::tokens($spec);
            $present = array_key_exists($field, $input);
            $value = $present ? $input[$field] : null;
            if (!$present || $value === null || ($value === '' && !isset($tok['string']) && !isset($tok['_any']) && self::isNumericType($tok))) {
                if (!$present && isset($tok['opt'])) continue;
                if ($present && $value === null && isset($tok['opt'])) {
                    $out[$field] = null;
                    continue;
                }
                if (!isset($tok['opt'])) $errors[] = "$label should not be empty";
                continue;
            }
            $checked = self::check($value, $tok, $nested, $label, $errors);
            if ($checked !== self::SKIP) $out[$field] = $checked;
        }
        return $out;
    }

    private const SKIP = "\0skip";

    /** @return array<string,string|true> */
    private static function tokens(string $spec): array
    {
        $tok = [];
        foreach (explode('|', $spec) as $t) {
            if ($t === '') continue;
            $p = strpos($t, ':');
            if ($p === false) $tok[$t] = true;
            else $tok[substr($t, 0, $p)] = substr($t, $p + 1);
        }
        return $tok;
    }

    private static function isNumericType(array $tok): bool
    {
        return isset($tok['int']) || isset($tok['num']) || isset($tok['dec']) || isset($tok['bool']);
    }

    private static function check(mixed $v, array $tok, array $nested, string $label, array &$errors): mixed
    {
        $before = count($errors);
        if (isset($tok['string']) || isset($tok['email']) || isset($tok['uuid']) || isset($tok['date']) || isset($tok['enum']) || isset($tok['in'])) {
            if (!is_string($v)) {
                $errors[] = "$label must be a string";
                return self::SKIP;
            }
            if (isset($tok['trim'])) $v = trim($v);
            if (isset($tok['email']) && !filter_var($v, FILTER_VALIDATE_EMAIL)) $errors[] = "$label must be an email";
            if (isset($tok['uuid']) && !preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $v)) $errors[] = "$label must be a UUID";
            if (isset($tok['date'])) {
                try {
                    new \DateTimeImmutable($v);
                } catch (\Throwable) {
                    $errors[] = "$label must be a valid ISO 8601 date string";
                }
            }
            if (isset($tok['enum'])) {
                $values = (self::enums())[$tok['enum']] ?? [];
                if (!in_array($v, $values, true)) $errors[] = "$label must be one of the following values: " . implode(', ', $values);
            }
            if (isset($tok['in'])) {
                $values = explode(',', (string)$tok['in']);
                if (!in_array($v, $values, true)) $errors[] = "$label must be one of the following values: " . implode(', ', $values);
            }
            $len = mb_strlen($v);
            if (isset($tok['min']) && isset($tok['string']) && $len < (int)$tok['min']) $errors[] = "$label must be longer than or equal to {$tok['min']} characters";
            if (isset($tok['max']) && isset($tok['string']) && $len > (int)$tok['max']) $errors[] = "$label must be shorter than or equal to {$tok['max']} characters";
            if (isset($tok['len'])) {
                [$a, $b] = array_map('intval', explode(',', (string)$tok['len']) + [1 => PHP_INT_MAX]);
                if ($len < $a || $len > $b) $errors[] = "$label must be longer than or equal to $a and shorter than or equal to $b characters";
            }
            return count($errors) > $before ? self::SKIP : $v;
        }
        if (isset($tok['int']) || isset($tok['num']) || isset($tok['dec'])) {
            if (is_string($v) && is_numeric($v)) $v = (isset($tok['int']) && ctype_digit(ltrim($v, '-'))) ? (int)$v : (isset($tok['dec']) ? $v : $v + 0);
            if (is_bool($v) || !(is_int($v) || is_float($v) || (isset($tok['dec']) && is_string($v) && is_numeric($v)))) {
                $errors[] = isset($tok['int']) ? "$label must be an integer number" : "$label must be a number conforming to the specified constraints";
                return self::SKIP;
            }
            if (isset($tok['int']) && (float)$v != (int)$v) {
                $errors[] = "$label must be an integer number";
                return self::SKIP;
            }
            if (isset($tok['int'])) $v = (int)$v;
            $n = (float)$v;
            if (isset($tok['min']) && $n < (float)$tok['min']) $errors[] = "$label must not be less than {$tok['min']}";
            if (isset($tok['max']) && $n > (float)$tok['max']) $errors[] = "$label must not be greater than {$tok['max']}";
            return count($errors) > $before ? self::SKIP : $v;
        }
        if (isset($tok['bool'])) {
            if (is_string($v)) $v = $v === 'true' ? true : ($v === 'false' ? false : $v);
            if (!is_bool($v)) {
                $errors[] = "$label must be a boolean value";
                return self::SKIP;
            }
            return $v;
        }
        if (isset($tok['arr'])) {
            if (!is_array($v) || (!array_is_list($v) && $v !== [])) {
                $errors[] = "$label must be an array";
                return self::SKIP;
            }
            $n = count($v);
            if (isset($tok['min']) && $n < (int)$tok['min']) $errors[] = "$label must contain at least {$tok['min']} elements";
            if (isset($tok['max']) && $n > (int)$tok['max']) $errors[] = "$label must contain no more than {$tok['max']} elements";
            $of = $nested['of'] ?? null;
            if ($of !== null) {
                $items = [];
                foreach ($v as $i => $item) {
                    if (is_array($of)) {
                        $items[] = self::object($item, $of, "$label.$i.", $errors);
                    } else {
                        $c = self::check($item, self::tokens($of . '|req'), [], "$label.$i", $errors);
                        if ($c !== self::SKIP) $items[] = $c;
                    }
                }
                $v = $items;
            }
            return count($errors) > $before ? self::SKIP : $v;
        }
        if (isset($tok['obj'])) {
            if (!is_array($v) || array_is_list($v) && $v !== []) {
                $errors[] = "$label must be an object";
                return self::SKIP;
            }
            if (isset($nested['fields'])) return self::object($v, $nested['fields'], "$label.", $errors);
            return $v;
        }
        return $v; // any
    }

    /** @return array<string,list<string>> */
    private static function enums(): array
    {
        return self::$enums ??= (require dirname(__DIR__) . '/Generated/schema.php')['enums'];
    }
}
