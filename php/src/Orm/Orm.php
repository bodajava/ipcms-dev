<?php
declare(strict_types=1);

namespace Ipcms\Orm;

use Ipcms\Support\Dec;

/**
 * A small Prisma-Client-shaped data layer over PDO, driven by the schema
 * metadata generated from backend/prisma/schema.prisma.
 *
 *   $orm->quote->findMany(['where' => [...], 'include' => [...], 'orderBy' => [...]]);
 *   $orm->transaction(fn (Orm $tx) => $tx->invoice->create([...]));
 *
 * The arguments, filters, nested writes, aggregates and error codes follow
 * Prisma's, so the NestJS services translate almost line for line. Values:
 * Decimal is a numeric string, DateTime a DateTimeImmutable (UTC), Json a PHP
 * array, enums strings.
 */
final class Orm
{
    /** @var array<string,array> */
    private array $models;
    /** @var array<string,string> lcfirst(Model) => Model */
    private array $names = [];
    /** @var array<string,ModelClient> */
    private array $clients = [];
    public readonly Query $query;
    private static ?\DateTimeZone $utc = null;

    public function __construct(public readonly Db $db, array $schema)
    {
        $this->models = $schema['models'];
        foreach ($this->models as $name => $_) $this->names[lcfirst($name)] = $name;
        $this->query = new Query($this);
    }

    public static function utc(): \DateTimeZone
    {
        return self::$utc ??= new \DateTimeZone('UTC');
    }

    public static function now(): \DateTimeImmutable
    {
        return new \DateTimeImmutable('now', self::utc());
    }

    public function __get(string $name): ModelClient
    {
        $model = $this->names[$name] ?? null;
        if ($model === null) throw new \LogicException("Unknown model client: $name");
        return $this->clients[$model] ??= new ModelClient($this, $model);
    }

    public function model(string $model): ModelClient
    {
        return $this->clients[$model] ??= new ModelClient($this, $model);
    }

    public function meta(string $model): array
    {
        return $this->models[$model] ?? throw new \LogicException("Unknown model: $model");
    }

    public function hasModel(string $model): bool
    {
        return isset($this->models[$model]);
    }

    /** Runs $fn(Orm) inside a transaction (joining the outer one if any). */
    public function transaction(callable $fn): mixed
    {
        return $this->db->transaction(fn () => $fn($this));
    }

    /** @return list<array<string,mixed>> */
    public function raw(string $sql, array $params = []): array
    {
        return $this->db->select($sql, $params);
    }

    public function rawExecute(string $sql, array $params = []): int
    {
        return $this->db->execute($sql, $params);
    }

    // --- value conversion -------------------------------------------------

    public function fromDb(string $model, string $field, mixed $v): mixed
    {
        if ($v === null) return null;
        $f = $this->models[$model]['fields'][$field];
        return match ($f['t']) {
            'DateTime' => $v instanceof \DateTimeInterface ? $v : new \DateTimeImmutable((string)$v, self::utc()),
            'Decimal' => Dec::norm($v),
            'Boolean' => (bool)$v,
            'Int', 'BigInt' => (int)$v,
            'Float' => (float)$v,
            'Json' => is_string($v) ? json_decode($v, true) : $v,
            default => (string)$v,
        };
    }

    public function toDb(string $model, string $field, mixed $v): mixed
    {
        if ($v === null) return null;
        $f = $this->models[$model]['fields'][$field];
        switch ($f['t']) {
            case 'DateTime':
                return self::dateToDb($v);
            case 'Boolean':
                return $v ? 1 : 0;
            case 'Decimal':
                return Dec::norm($v);
            case 'Json':
                return \Ipcms\Support\Json::encode($v);
            case 'Int':
            case 'BigInt':
                return (int)$v;
            case 'Float':
                return (float)$v;
            default:
                return is_bool($v) ? ($v ? '1' : '0') : (string)$v;
        }
    }

    public static function dateToDb(mixed $v): string
    {
        if (!$v instanceof \DateTimeInterface) {
            if (is_int($v) || is_float($v)) $v = (new \DateTimeImmutable('@' . (int)floor($v / 1000)))->setTimezone(self::utc());
            else $v = new \DateTimeImmutable((string)$v, self::utc());
        }
        $d = \DateTimeImmutable::createFromInterface($v)->setTimezone(self::utc());
        return $d->format('Y-m-d H:i:s.v');
    }
}
