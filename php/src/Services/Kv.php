<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Orm\Orm;

/**
 * Rate-limit counters and OTP codes, in the KeyValueEntry table (the app uses
 * no Redis, so it runs on ordinary shared hosting).
 */
final class Kv
{
    public function __construct(private readonly Orm $orm)
    {
    }

    public function set(string $key, string $value, int $ttlSeconds): void
    {
        $expires = Orm::dateToDb(new \DateTimeImmutable("+$ttlSeconds seconds", Orm::utc()));
        $this->orm->rawExecute(
            'INSERT INTO KeyValueEntry (`key`, value, count, expiresAt, createdAt) VALUES (?, ?, 0, ?, NOW(3))
             ON DUPLICATE KEY UPDATE value = VALUES(value), expiresAt = VALUES(expiresAt)',
            [$key, $value, $expires],
        );
        $this->maybeCleanup();
    }

    public function get(string $key): ?string
    {
        $rows = $this->orm->raw('SELECT value FROM KeyValueEntry WHERE `key` = ? AND expiresAt >= NOW(3)', [$key]);
        return $rows ? (string)$rows[0]['value'] : null;
    }

    public function del(string ...$keys): void
    {
        if (!$keys) return;
        $this->orm->rawExecute('DELETE FROM KeyValueEntry WHERE `key` IN (' . implode(',', array_fill(0, count($keys), '?')) . ')', $keys);
    }

    /** Atomic increment-or-create; a lapsed window restarts at 1. */
    public function incr(string $key, ?int $ttlSeconds = null): int
    {
        $expires = Orm::dateToDb(new \DateTimeImmutable('+' . ($ttlSeconds ?? 3600) . ' seconds', Orm::utc()));
        $this->orm->rawExecute(
            "INSERT INTO KeyValueEntry (`key`, value, count, expiresAt, createdAt) VALUES (?, '', 1, ?, NOW(3))
             ON DUPLICATE KEY UPDATE
               count = IF(expiresAt < NOW(3), 1, count + 1),
               expiresAt = IF(expiresAt < NOW(3), VALUES(expiresAt), expiresAt)",
            [$key, $expires],
        );
        $rows = $this->orm->raw('SELECT count FROM KeyValueEntry WHERE `key` = ?', [$key]);
        $this->maybeCleanup();
        return (int)($rows[0]['count'] ?? 1);
    }

    public function expire(string $key, int $ttlSeconds): void
    {
        $this->orm->rawExecute('UPDATE KeyValueEntry SET expiresAt = ? WHERE `key` = ?', [
            Orm::dateToDb(new \DateTimeImmutable("+$ttlSeconds seconds", Orm::utc())),
            $key,
        ]);
    }

    /** Deletes every lapsed row now (the opportunistic cleanup only runs on ~1% of writes); the row count. */
    public function purgeExpired(): int
    {
        return $this->orm->rawExecute('DELETE FROM KeyValueEntry WHERE expiresAt < NOW(3)');
    }

    private function maybeCleanup(): void
    {
        if (random_int(1, 100) !== 1) return;
        try {
            $this->orm->rawExecute('DELETE FROM KeyValueEntry WHERE expiresAt < NOW(3)');
        } catch (\Throwable) {
        }
    }
}
