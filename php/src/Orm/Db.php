<?php
declare(strict_types=1);

namespace Ipcms\Orm;

use Ipcms\Support\Env;

/** The one PDO connection, with transactions that nest and MySQL errors mapped to PrismaError. */
final class Db
{
    private int $depth = 0;

    public function __construct(private readonly \PDO $pdo)
    {
    }

    public static function fromEnv(): self
    {
        $url = Env::get('DATABASE_URL');
        if (!$url) throw new \RuntimeException('DATABASE_URL is not set');
        $p = parse_url($url);
        if ($p === false || !isset($p['host'])) throw new \RuntimeException('DATABASE_URL is not a valid URL');
        $db = ltrim($p['path'] ?? '', '/');
        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $p['host'], $p['port'] ?? 3306, $db);
        $pdo = new \PDO($dsn, isset($p['user']) ? rawurldecode($p['user']) : '', isset($p['pass']) ? rawurldecode($p['pass']) : '', [
            \PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION,
            \PDO::ATTR_DEFAULT_FETCH_MODE => \PDO::FETCH_ASSOC,
            \PDO::ATTR_EMULATE_PREPARES => false,
            \PDO::ATTR_STRINGIFY_FETCHES => false,
        ]);
        // Dates are stored in UTC, as Prisma wrote them.
        $pdo->exec("SET time_zone = '+00:00'");
        $pdo->exec("SET SESSION sql_mode = REPLACE(@@sql_mode, 'ONLY_FULL_GROUP_BY', '')");
        return new self($pdo);
    }

    /** @return list<array<string,mixed>> */
    public function select(string $sql, array $params = []): array
    {
        $stmt = $this->run($sql, $params);
        return $stmt->fetchAll();
    }

    /** Affected row count. */
    public function execute(string $sql, array $params = []): int
    {
        return $this->run($sql, $params)->rowCount();
    }

    public function lastInsertId(): string
    {
        return (string)$this->pdo->lastInsertId();
    }

    /**
     * Runs $fn in a transaction. A nested call joins the outer one, so a
     * service can call another service's transactional method freely.
     */
    public function transaction(callable $fn): mixed
    {
        if ($this->depth > 0) {
            $this->depth++;
            try {
                return $fn();
            } finally {
                $this->depth--;
            }
        }
        $this->pdo->beginTransaction();
        $this->depth = 1;
        try {
            $result = $fn();
            $this->pdo->commit();
            return $result;
        } catch (\Throwable $e) {
            if ($this->pdo->inTransaction()) $this->pdo->rollBack();
            throw $e;
        } finally {
            $this->depth = 0;
        }
    }

    public function inTransaction(): bool
    {
        return $this->depth > 0;
    }

    private function run(string $sql, array $params): \PDOStatement
    {
        try {
            $stmt = $this->pdo->prepare($sql);
            $i = 1;
            foreach ($params as $v) {
                if ($v === null) $stmt->bindValue($i, null, \PDO::PARAM_NULL);
                elseif (is_int($v)) $stmt->bindValue($i, $v, \PDO::PARAM_INT);
                elseif (is_bool($v)) $stmt->bindValue($i, $v ? 1 : 0, \PDO::PARAM_INT);
                elseif (is_float($v)) $stmt->bindValue($i, rtrim(rtrim(sprintf('%.12F', $v), '0'), '.'), \PDO::PARAM_STR);
                else $stmt->bindValue($i, (string)$v, \PDO::PARAM_STR);
                $i++;
            }
            $stmt->execute();
            return $stmt;
        } catch (\PDOException $e) {
            $code = (int)($e->errorInfo[1] ?? 0);
            if ($code === 1062) {
                $target = null;
                if (preg_match("/for key '([^']+)'/", $e->getMessage(), $m)) $target = $m[1];
                throw new PrismaError('P2002', 'Unique constraint failed on the constraint: `' . ($target ?? 'unknown') . '`', ['target' => $target]);
            }
            if ($code === 1451 || $code === 1452) {
                throw new PrismaError('P2003', 'Foreign key constraint failed', ['field_name' => $e->getMessage()]);
            }
            throw $e;
        }
    }
}
