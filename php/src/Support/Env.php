<?php
declare(strict_types=1);

namespace Ipcms\Support;

/**
 * Configuration from the process environment, with php/.env (the same
 * KEY=value format as backend/.env) filling in what the host did not set.
 */
final class Env
{
    private static bool $loaded = false;
    /** @var array<string,string> */
    private static array $values = [];

    public static function load(string $file): void
    {
        if (self::$loaded) return;
        self::$loaded = true;
        if (!is_file($file)) return;
        foreach (preg_split('/\R/', (string)file_get_contents($file)) as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#') continue;
            $eq = strpos($line, '=');
            if ($eq === false) continue;
            $key = trim(substr($line, 0, $eq));
            $val = trim(substr($line, $eq + 1));
            if (strlen($val) >= 2 && ($val[0] === '"' || $val[0] === "'") && $val[strlen($val) - 1] === $val[0]) {
                $val = substr($val, 1, -1);
            }
            self::$values[$key] = $val;
        }
    }

    public static function get(string $key, ?string $default = null): ?string
    {
        $v = getenv($key);
        if ($v !== false && $v !== '') return $v;
        return self::$values[$key] ?? $default;
    }

    public static function bool(string $key, bool $default = false): bool
    {
        $v = self::get($key);
        if ($v === null) return $default;
        return in_array(strtolower($v), ['1', 'true', 'yes', 'on'], true);
    }

    public static function isProduction(): bool
    {
        return self::get('NODE_ENV', self::get('APP_ENV', 'development')) === 'production';
    }
}
