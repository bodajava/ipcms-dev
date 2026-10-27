<?php
declare(strict_types=1);

namespace Ipcms\Support;

/**
 * One-line notes in storage/logs/app.log, next to the exception traces that
 * Kernel::log() writes. Never throws: a log that cannot be written must not
 * break the request (or the cron run) that wanted to say something.
 *
 * bin/cron.php sets $echo with --verbose so a manual run shows the same lines.
 */
final class Log
{
    public static bool $echo = false;

    public static function dir(): string
    {
        return dirname(__DIR__, 2) . '/storage/logs';
    }

    public static function write(string $level, string $message): void
    {
        $line = sprintf("[%s] %s: %s\n", gmdate('c'), strtoupper($level), rtrim($message));
        try {
            $dir = self::dir();
            if (!is_dir($dir)) @mkdir($dir, 0775, true);
            @file_put_contents($dir . '/app.log', $line, FILE_APPEND);
        } catch (\Throwable) {
        }
        if (self::$echo) echo $line;
    }
}
