<?php
declare(strict_types=1);

namespace Ipcms\Support;

/**
 * Work that rides on another request, since there is no in-process scheduler:
 * the hourly stock sweep runs from the notification bell's poll. Under the
 * Kernel the hooks are queued and run after the response has been sent, so a
 * sweep (and the digest emails it may send) never holds up the poll that
 * happened to trigger it. bin/cron.php is the scheduled equivalent.
 */
final class Hooks
{
    /** @var list<callable> */
    public static array $poll = [];
    /** Set by the Kernel's run(): poll hooks are queued for after the response instead of run inline. */
    public static bool $afterResponse = false;
    /** @var list<callable> */
    private static array $queued = [];

    public static function onPoll(callable $hook): void
    {
        self::$poll[] = $hook;
    }

    /** Runs the poll hooks (or queues them for after the response), never letting one break the caller. */
    public static function runPoll(): void
    {
        foreach (self::$poll as $hook) self::defer($hook);
    }

    /** Runs $job once the response is on its way (immediately when there is no response, as in a test), never letting it break the caller. */
    public static function defer(callable $job): void
    {
        if (self::$afterResponse) self::$queued[] = $job;
        else self::runAll([$job]);
    }

    /** Runs what runPoll() queued; called by the Kernel once the response is on its way. */
    public static function runQueued(): void
    {
        $queue = self::$queued;
        self::$queued = [];
        self::runAll($queue);
    }

    /** @param list<callable> $hooks */
    private static function runAll(array $hooks): void
    {
        foreach ($hooks as $hook) {
            try {
                $hook();
            } catch (\Throwable $e) {
                \Ipcms\Kernel::log($e);
            }
        }
    }
}
