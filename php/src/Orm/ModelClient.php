<?php
declare(strict_types=1);

namespace Ipcms\Orm;

use Ipcms\Support\Dec;
use Ipcms\Support\Uuid;

/** One model's operations, with Prisma Client's method names and argument shapes. */
final class ModelClient
{
    private array $meta;

    public function __construct(private readonly Orm $orm, private readonly string $model)
    {
        $this->meta = $orm->meta($model);
    }

    private function t(): string
    {
        return '`' . $this->meta['table'] . '`';
    }

    // ======================================================================
    // Reads
    // ======================================================================

    /** @return array<string,mixed>|null */
    public function findUnique(array $args): ?array
    {
        return $this->findFirst($args);
    }

    public function findUniqueOrThrow(array $args): array
    {
        return $this->findFirst($args) ?? throw new PrismaError('P2025', 'No record was found for a query.');
    }

    public function findFirstOrThrow(array $args): array
    {
        return $this->findFirst($args) ?? throw new PrismaError('P2025', 'No record was found for a query.');
    }

    public function findFirst(array $args = []): ?array
    {
        $args['take'] = 1;
        $rows = $this->findMany($args);
        return $rows[0] ?? null;
    }

    /** @return list<array<string,mixed>> */
    public function findMany(array $args = []): array
    {
        $rows = $this->selectRaw($args['where'] ?? [], $args['orderBy'] ?? null, $args['take'] ?? null, $args['skip'] ?? null);
        if (!empty($args['distinct'])) {
            $seen = [];
            $rows = array_values(array_filter($rows, function ($r) use ($args, &$seen) {
                $k = json_encode(array_map(fn ($f) => $r[$f] instanceof \DateTimeInterface ? $r[$f]->format('c') : $r[$f], (array)$args['distinct']));
                if (isset($seen[$k])) return false;
                return $seen[$k] = true;
            }));
        }
        return $this->shape($rows, $args);
    }

    /** All matching rows with every scalar, no relations. @return list<array<string,mixed>> */
    public function selectRaw(array $where = [], mixed $orderBy = null, ?int $take = null, ?int $skip = null): array
    {
        $a = $this->orm->query->alias();
        $params = [];
        $w = $this->orm->query->where($this->model, $where, $a, $params);
        $o = $this->orm->query->order($this->model, $orderBy, $a, $params);
        $sql = "SELECT `$a`.* FROM " . $this->t() . " `$a` WHERE $w" . ($o ? " $o" : '');
        if ($take !== null) {
            $sql .= ' LIMIT ' . max(0, $take) . ($skip ? ' OFFSET ' . max(0, $skip) : '');
        } elseif ($skip) {
            $sql .= ' LIMIT 18446744073709551615 OFFSET ' . max(0, $skip);
        }
        return array_map([$this, 'hydrate'], $this->orm->db->select($sql, $params));
    }

    /** @param array<string,mixed> $row */
    private function hydrate(array $row): array
    {
        $out = [];
        foreach ($row as $col => $val) {
            $out[$col] = isset($this->meta['fields'][$col]) ? $this->orm->fromDb($this->model, $col, $val) : $val;
        }
        return $out;
    }

    public function count(array $args = []): int
    {
        $a = $this->orm->query->alias();
        $params = [];
        $w = $this->orm->query->where($this->model, $args['where'] ?? [], $a, $params);
        $rows = $this->orm->db->select("SELECT COUNT(*) AS c FROM " . $this->t() . " `$a` WHERE $w", $params);
        return (int)$rows[0]['c'];
    }

    // --- relations, select, include ---------------------------------------

    /**
     * Loads the relations named by `select`/`include`, adds `_count`, and
     * prunes to `select`. Relations load in one query per relation, not per row.
     *
     * @param list<array<string,mixed>> $rows
     * @return list<array<string,mixed>>
     */
    public function shape(array $rows, array $args): array
    {
        if (!$rows) return [];
        $select = $args['select'] ?? null;
        $spec = $select ?? ($args['include'] ?? []);
        $counts = null;
        foreach ($spec as $k => $v) {
            if ($v === false || $v === null) continue;
            if ($k === '_count') {
                $counts = $v;
                continue;
            }
            if (isset($this->meta['rels'][$k])) $rows = $this->loadRelation($rows, $k, $v === true ? [] : $v);
        }
        if ($counts !== null) $rows = $this->loadCounts($rows, $counts);
        if ($select !== null) {
            $keep = [];
            foreach ($select as $k => $v) if ($v !== false && $v !== null) $keep[$k] = true;
            foreach ($rows as $i => $r) $rows[$i] = array_intersect_key($r, $keep);
        }
        return $rows;
    }

    /** @param list<array<string,mixed>> $rows */
    private function loadRelation(array $rows, string $rname, array $relArgs): array
    {
        $rel = $this->meta['rels'][$rname];
        $child = $this->orm->model($rel['model']);
        // Single-column keys cover this schema; assert it so a future composite one fails loudly.
        if (count($rel['fk']) !== 1) throw new \LogicException("Composite relation keys are not supported: {$this->model}.$rname");
        $fk = $rel['fk'][0];
        $ref = $rel['ref'][0];
        // parentCol: the column on THIS model; childCol: the column on the related model.
        [$parentCol, $childCol] = $rel['owner'] ? [$fk, $ref] : [$ref, $fk];

        $vals = [];
        foreach ($rows as $r) if (($r[$parentCol] ?? null) !== null) $vals[(string)($r[$parentCol] instanceof \DateTimeInterface ? $r[$parentCol]->format('c') : $r[$parentCol])] = $r[$parentCol];
        $grouped = [];
        if ($vals) {
            $where = ['AND' => [[$childCol => ['in' => array_values($vals)]]]];
            if (!empty($relArgs['where'])) $where['AND'][] = $relArgs['where'];
            $children = $child->selectRaw($where, $relArgs['orderBy'] ?? null);
            foreach ($children as $c) $grouped[(string)$c[$childCol]][] = $c;
        }

        $list = [];
        $position = [];
        foreach ($grouped as $key => $items) {
            if ($rel['list']) {
                $skip = (int)($relArgs['skip'] ?? 0);
                $take = $relArgs['take'] ?? null;
                if ($skip || $take !== null) $items = array_slice($items, $skip, $take);
            } else {
                $items = array_slice($items, 0, 1);
            }
            foreach ($items as $it) {
                $position[] = [$key, $it];
            }
        }
        // Shape all children together (nested include/select), then regroup.
        $nested = array_intersect_key($relArgs, ['select' => 1, 'include' => 1]);
        $flat = array_column($position, 1);
        $shaped = ($nested && $flat) ? $child->shape($flat, $nested) : $flat;
        $byKey = [];
        foreach ($position as $i => [$key, $_]) $byKey[$key][] = $shaped[$i];

        foreach ($rows as $i => $r) {
            $pv = $r[$parentCol] ?? null;
            $key = $pv === null ? null : (string)($pv instanceof \DateTimeInterface ? $pv->format('c') : $pv);
            $found = $key !== null ? ($byKey[$key] ?? []) : [];
            $rows[$i][$rname] = $rel['list'] ? $found : ($found[0] ?? null);
        }
        return $rows;
    }

    /** @param list<array<string,mixed>> $rows */
    private function loadCounts(array $rows, mixed $spec): array
    {
        $wanted = [];
        if ($spec === true) {
            foreach ($this->meta['rels'] as $n => $r) if ($r['list']) $wanted[$n] = true;
        } else {
            foreach (($spec['select'] ?? []) as $n => $v) if ($v !== false) $wanted[$n] = $v;
        }
        foreach ($wanted as $rname => $cfg) {
            $rel = $this->meta['rels'][$rname];
            $child = $this->orm->model($rel['model']);
            $fk = $rel['fk'][0];
            $ref = $rel['ref'][0];
            [$parentCol, $childCol] = $rel['owner'] ? [$fk, $ref] : [$ref, $fk];
            $vals = [];
            foreach ($rows as $r) if (($r[$parentCol] ?? null) !== null) $vals[(string)$r[$parentCol]] = $r[$parentCol];
            $counts = [];
            if ($vals) {
                $where = ['AND' => [[$childCol => ['in' => array_values($vals)]]]];
                if (is_array($cfg) && !empty($cfg['where'])) $where['AND'][] = $cfg['where'];
                $g = $child->groupBy(['by' => [$childCol], 'where' => $where, '_count' => ['_all' => true]]);
                foreach ($g as $row) $counts[(string)$row[$childCol]] = $row['_count']['_all'];
            }
            foreach ($rows as $i => $r) {
                $rows[$i]['_count'] ??= [];
                $rows[$i]['_count'][$rname] = $counts[(string)($r[$parentCol] ?? '')] ?? 0;
            }
        }
        return $rows;
    }

    // ======================================================================
    // Writes
    // ======================================================================

    public function create(array $args): array
    {
        $pk = $this->insertOne($args['data'] ?? []);
        return $this->findUniqueOrThrow(array_merge(['where' => $pk], array_intersect_key($args, ['select' => 1, 'include' => 1])));
    }

    /** @return array{count:int} */
    public function createMany(array $args): array
    {
        $data = $args['data'] ?? [];
        if (!$data) return ['count' => 0];
        $skip = !empty($args['skipDuplicates']);
        $n = 0;
        foreach (array_chunk($data, 200) as $chunk) {
            $n += $this->insertBatch($chunk, $skip);
        }
        return ['count' => $n];
    }

    public function update(array $args): array
    {
        $row = $this->selectRaw($args['where'] ?? [], null, 1)[0] ?? null;
        if ($row === null) {
            throw new PrismaError('P2025', 'An operation failed because it depends on one or more records that were required but not found. No record was found for an update.');
        }
        $pkWhere = $this->pkWhere($row);
        $this->applyUpdate($row, $pkWhere, $args['data'] ?? []);
        return $this->findUniqueOrThrow(array_merge(['where' => $pkWhere], array_intersect_key($args, ['select' => 1, 'include' => 1])));
    }

    /** @return array{count:int} */
    public function updateMany(array $args): array
    {
        $data = $args['data'] ?? [];
        $a = $this->orm->query->alias();
        $params = [];
        $sets = $this->scalarSets($data, $a, $params);
        if (!$sets) return ['count' => 0];
        $w = $this->orm->query->where($this->model, $args['where'] ?? [], $a, $params);
        $n = $this->orm->db->execute('UPDATE ' . $this->t() . " `$a` SET " . implode(', ', $sets) . " WHERE $w", $params);
        return ['count' => $n];
    }

    public function upsert(array $args): array
    {
        $row = $this->selectRaw($args['where'] ?? [], null, 1)[0] ?? null;
        $shape = array_intersect_key($args, ['select' => 1, 'include' => 1]);
        if ($row === null) return $this->create(array_merge(['data' => $args['create'] ?? []], $shape));
        return $this->update(array_merge(['where' => $this->pkWhere($row), 'data' => $args['update'] ?? []], $shape));
    }

    public function delete(array $args): array
    {
        $row = $this->findFirst(array_merge(['where' => $args['where'] ?? []], array_intersect_key($args, ['select' => 1, 'include' => 1])));
        if ($row === null) {
            throw new PrismaError('P2025', 'An operation failed because it depends on one or more records that were required but not found. No record was found for a delete.');
        }
        $a = $this->orm->query->alias();
        $params = [];
        $w = $this->orm->query->where($this->model, $this->pkWhere($row), $a, $params);
        $this->orm->db->execute("DELETE `$a` FROM " . $this->t() . " `$a` WHERE $w", $params);
        return $row;
    }

    /** @return array{count:int} */
    public function deleteMany(array $args = []): array
    {
        $a = $this->orm->query->alias();
        $params = [];
        $w = $this->orm->query->where($this->model, $args['where'] ?? [], $a, $params);
        return ['count' => $this->orm->db->execute("DELETE `$a` FROM " . $this->t() . " `$a` WHERE $w", $params)];
    }

    // --- write helpers ----------------------------------------------------

    /** @param array<string,mixed> $row */
    private function pkWhere(array $row): array
    {
        $pk = $this->meta['pk'] ?? null;
        if (!$pk) throw new \LogicException("{$this->model} has no primary key");
        $w = [];
        foreach ($pk as $c) $w[$c] = $row[$c];
        return $w;
    }

    private function now(): \DateTimeImmutable
    {
        return Orm::now();
    }

    /**
     * Inserts one row (with nested relation writes) and returns its primary-key where.
     *
     * @param array<string,mixed> $data
     */
    public function insertOne(array $data): array
    {
        $scalar = [];
        $relOps = [];
        foreach ($data as $k => $v) {
            if (isset($this->meta['fields'][$k])) $scalar[$k] = $v;
            elseif (isset($this->meta['rels'][$k])) $relOps[$k] = $v;
            else throw new \InvalidArgumentException("Unknown field {$this->model}.$k");
        }
        foreach ($relOps as $rname => $ops) {
            $rel = $this->meta['rels'][$rname];
            if ($rel['owner'] && !$rel['list']) {
                $this->applyOwnerOps($rel, $ops, $scalar);
                unset($relOps[$rname]);
            }
        }
        $row = $this->withDefaults($scalar);
        $cols = [];
        $vals = [];
        foreach ($row as $f => $v) {
            $cols[] = '`' . $f . '`';
            $vals[] = $this->orm->toDb($this->model, $f, $v);
        }
        $this->orm->db->execute('INSERT INTO ' . $this->t() . ' (' . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')', $vals);

        $pkCols = $this->meta['pk'] ?? [];
        $pk = [];
        foreach ($pkCols as $c) {
            $pk[$c] = $row[$c] ?? $this->castId($this->orm->db->lastInsertId(), $c);
        }
        if ($relOps) {
            $parent = $this->findFirst(['where' => $pk]);
            foreach ($relOps as $rname => $ops) $this->applyInverseOps($this->meta['rels'][$rname], $ops, $parent);
        }
        return $pk;
    }

    private function castId(string $id, string $col): int|string
    {
        return in_array($this->meta['fields'][$col]['t'], ['Int', 'BigInt'], true) ? (int)$id : $id;
    }

    /** @param list<array<string,mixed>> $chunk */
    private function insertBatch(array $chunk, bool $ignore): int
    {
        $rows = [];
        $cols = [];
        foreach ($chunk as $data) {
            $row = $this->withDefaults($data);
            foreach (array_keys($row) as $c) $cols[$c] = true;
            $rows[] = $row;
        }
        $names = array_keys($cols);
        $params = [];
        $tuples = [];
        foreach ($rows as $row) {
            $ph = [];
            foreach ($names as $c) {
                $params[] = array_key_exists($c, $row) ? $this->orm->toDb($this->model, $c, $row[$c]) : null;
                $ph[] = '?';
            }
            $tuples[] = '(' . implode(',', $ph) . ')';
        }
        $sql = 'INSERT ' . ($ignore ? 'IGNORE ' : '') . 'INTO ' . $this->t() . ' (' . implode(',', array_map(fn ($c) => "`$c`", $names)) . ') VALUES ' . implode(',', $tuples);
        return $this->orm->db->execute($sql, $params);
    }

    /** Scalars plus schema defaults and @updatedAt. @param array<string,mixed> $scalar */
    private function withDefaults(array $scalar): array
    {
        $row = [];
        foreach ($this->meta['fields'] as $f => $def) {
            if (array_key_exists($f, $scalar)) {
                $row[$f] = $scalar[$f];
                continue;
            }
            if (isset($def['default'])) {
                $d = $def['default'];
                if ($d[0] === 'uuid') $row[$f] = Uuid::v4();
                elseif ($d[0] === 'now') $row[$f] = $this->now();
                elseif ($d[0] === 'value') $row[$f] = $d[1];
                continue; // 'auto' left to the database
            }
            if (!empty($def['updatedAt'])) $row[$f] = $this->now();
        }
        return $row;
    }

    /** SET fragments for scalar updates, with increment/decrement/multiply/divide. @return list<string> */
    private function scalarSets(array $data, string $alias, array &$params): array
    {
        $sets = [];
        foreach ($data as $k => $v) {
            if (!isset($this->meta['fields'][$k])) continue;
            $col = "`$alias`.`$k`";
            $isJson = $this->meta['fields'][$k]['t'] === 'Json';
            if (is_array($v) && !$isJson && $v !== []) {
                $op = array_key_first($v);
                $x = $v[$op];
                switch ($op) {
                    case 'set':
                        $params[] = $this->orm->toDb($this->model, $k, $x);
                        $sets[] = "$col = ?";
                        break;
                    case 'increment':
                        $params[] = $this->orm->toDb($this->model, $k, $x);
                        $sets[] = "$col = $col + ?";
                        break;
                    case 'decrement':
                        $params[] = $this->orm->toDb($this->model, $k, $x);
                        $sets[] = "$col = $col - ?";
                        break;
                    case 'multiply':
                        $params[] = $this->orm->toDb($this->model, $k, $x);
                        $sets[] = "$col = $col * ?";
                        break;
                    case 'divide':
                        $params[] = $this->orm->toDb($this->model, $k, $x);
                        $sets[] = "$col = $col / ?";
                        break;
                    default:
                        throw new \InvalidArgumentException("Unsupported update operator $op on {$this->model}.$k");
                }
                continue;
            }
            $params[] = $this->orm->toDb($this->model, $k, $v);
            $sets[] = "$col = ?";
        }
        foreach ($this->meta['fields'] as $f => $def) {
            if (!empty($def['updatedAt']) && !array_key_exists($f, $data)) {
                $params[] = Orm::dateToDb($this->now());
                $sets[] = "`$alias`.`$f` = ?";
            }
        }
        return $sets;
    }

    /** @param array<string,mixed> $row @param array<string,mixed> $pkWhere */
    private function applyUpdate(array $row, array $pkWhere, array $data): void
    {
        $scalar = [];
        $relOps = [];
        foreach ($data as $k => $v) {
            if (isset($this->meta['fields'][$k])) $scalar[$k] = $v;
            elseif (isset($this->meta['rels'][$k])) $relOps[$k] = $v;
            else throw new \InvalidArgumentException("Unknown field {$this->model}.$k");
        }
        $postOwner = [];
        foreach ($relOps as $rname => $ops) {
            $rel = $this->meta['rels'][$rname];
            if ($rel['owner'] && !$rel['list']) {
                $this->applyOwnerOps($rel, $ops, $scalar, $row, $postOwner);
                unset($relOps[$rname]);
            }
        }
        $a = $this->orm->query->alias();
        $params = [];
        $sets = $this->scalarSets($scalar, $a, $params);
        if ($sets) {
            $w = $this->orm->query->where($this->model, $pkWhere, $a, $params);
            $this->orm->db->execute('UPDATE ' . $this->t() . " `$a` SET " . implode(', ', $sets) . " WHERE $w", $params);
        }
        foreach ($postOwner as $fn) $fn();
        if ($relOps) {
            $fresh = $this->findFirst(['where' => $pkWhere]);
            foreach ($relOps as $rname => $ops) $this->applyInverseOps($this->meta['rels'][$rname], $ops, $fresh);
        }
    }

    /**
     * Relation writes where the foreign key lives on this model: they resolve
     * to a value for that column.
     *
     * @param array<string,mixed> $ops
     * @param array<string,mixed> $scalar
     * @param array<string,mixed>|null $row  the current row, on update
     * @param list<callable> $post  work to run after the UPDATE (updating the related row)
     */
    private function applyOwnerOps(array $rel, array $ops, array &$scalar, ?array $row = null, array &$post = []): void
    {
        $child = $this->orm->model($rel['model']);
        $fk = $rel['fk'][0];
        $ref = $rel['ref'][0];
        foreach ($ops as $op => $arg) {
            switch ($op) {
                case 'connect':
                    $target = $child->findFirst(['where' => $arg]) ?? throw new PrismaError('P2025', "An operation failed because it depends on one or more records that were required but not found. Expected 1 records to be connected, found 0 ({$rel['model']}).");
                    $scalar[$fk] = $target[$ref];
                    break;
                case 'disconnect':
                    $scalar[$fk] = null;
                    break;
                case 'create':
                    $pk = $child->insertOne($arg);
                    $created = $child->findFirst(['where' => $pk]);
                    $scalar[$fk] = $created[$ref];
                    break;
                case 'connectOrCreate':
                    $target = $child->findFirst(['where' => $arg['where']]);
                    if ($target === null) {
                        $pk = $child->insertOne($arg['create']);
                        $target = $child->findFirst(['where' => $pk]);
                    }
                    $scalar[$fk] = $target[$ref];
                    break;
                case 'update':
                    $post[] = function () use ($child, $rel, $arg, $row, $ref, $fk) {
                        $current = $row[$fk] ?? null;
                        if ($current === null) return;
                        $child->update(['where' => [$ref => $current], 'data' => $arg['data'] ?? $arg]);
                    };
                    break;
                case 'upsert':
                    $post[] = function () use ($child, $rel, $arg, $row, $ref, $fk) {
                        $current = $row[$fk] ?? null;
                        if ($current === null) return;
                        $child->update(['where' => [$ref => $current], 'data' => $arg['update']]);
                    };
                    break;
                default:
                    throw new \InvalidArgumentException("Unsupported nested write {$this->model}.{$rel['model']}.$op");
            }
        }
    }

    /**
     * Relation writes where the foreign key lives on the related model.
     *
     * @param array<string,mixed> $ops
     * @param array<string,mixed> $parent
     */
    private function applyInverseOps(array $rel, array $ops, array $parent): void
    {
        $child = $this->orm->model($rel['model']);
        $fk = $rel['fk'][0];
        $val = $parent[$rel['ref'][0]];
        $mine = [$fk => $val];
        $list = fn (mixed $x) => (is_array($x) && array_is_list($x)) ? $x : [$x];
        foreach ($ops as $op => $arg) {
            switch ($op) {
                case 'create':
                    foreach ($list($arg) as $d) $child->insertOne($d + $mine);
                    break;
                case 'createMany':
                    $rows = array_map(fn ($d) => $d + $mine, $arg['data'] ?? []);
                    if ($rows) $child->createMany(['data' => $rows, 'skipDuplicates' => $arg['skipDuplicates'] ?? false]);
                    break;
                case 'connect':
                    foreach ($list($arg) as $w) $child->updateMany(['where' => $w, 'data' => $mine]);
                    break;
                case 'disconnect':
                    foreach ($list($arg) as $w) $child->updateMany(['where' => ['AND' => [$w, $mine]], 'data' => [$fk => null]]);
                    break;
                case 'set':
                    $child->updateMany(['where' => $mine, 'data' => [$fk => null]]);
                    foreach ($list($arg) as $w) $child->updateMany(['where' => $w, 'data' => $mine]);
                    break;
                case 'delete':
                    foreach ($list($arg) as $w) $child->deleteMany(['where' => ['AND' => [$w, $mine]]]);
                    break;
                case 'deleteMany':
                    $child->deleteMany(['where' => ['AND' => [$arg ?: [], $mine]]]);
                    break;
                case 'update':
                    foreach ($list($arg) as $u) {
                        $where = isset($u['where']) ? ['AND' => [$u['where'], $mine]] : $mine;
                        foreach ($child->selectRaw($where) as $r) $child->update(['where' => $child->pkWhere($r), 'data' => $u['data'] ?? $u]);
                    }
                    break;
                case 'updateMany':
                    foreach ($list($arg) as $u) $child->updateMany(['where' => ['AND' => [$u['where'] ?? [], $mine]], 'data' => $u['data']]);
                    break;
                case 'upsert':
                    foreach ($list($arg) as $u) {
                        $existing = $child->selectRaw(['AND' => [$u['where'] ?? [], $mine]], null, 1)[0] ?? null;
                        if ($existing) $child->update(['where' => $child->pkWhere($existing), 'data' => $u['update']]);
                        else $child->insertOne($u['create'] + $mine);
                    }
                    break;
                default:
                    throw new \InvalidArgumentException("Unsupported nested write {$this->model}.{$rel['model']}.$op");
            }
        }
    }

    // ======================================================================
    // Aggregates
    // ======================================================================

    private const AGG = ['_sum' => 'SUM', '_avg' => 'AVG', '_min' => 'MIN', '_max' => 'MAX'];

    /** @return array<string,mixed> */
    public function aggregate(array $args): array
    {
        $a = $this->orm->query->alias();
        $params = [];
        $cols = $this->aggregateColumns($args, $a);
        $w = $this->orm->query->where($this->model, $args['where'] ?? [], $a, $params);
        $rows = $this->orm->db->select('SELECT ' . implode(', ', $cols) . ' FROM ' . $this->t() . " `$a` WHERE $w", $params);
        return $this->aggregateResult($rows[0] ?? [], $args);
    }

    /** @return list<array<string,mixed>> */
    public function groupBy(array $args): array
    {
        $a = $this->orm->query->alias();
        $params = [];
        $by = (array)$args['by'];
        $cols = array_map(fn ($f) => "`$a`.`$f`", $by);
        $cols = array_merge($cols, $this->aggregateColumns($args, $a));
        $w = $this->orm->query->where($this->model, $args['where'] ?? [], $a, $params);
        $sql = 'SELECT ' . implode(', ', $cols) . ' FROM ' . $this->t() . " `$a` WHERE $w GROUP BY " . implode(', ', array_map(fn ($f) => "`$a`.`$f`", $by));
        if (!empty($args['having'])) $sql .= ' HAVING ' . $this->having($args['having'], $a, $params);
        $order = $this->groupOrder($args['orderBy'] ?? null, $a, $by);
        if ($order) $sql .= " ORDER BY $order";
        if (isset($args['take'])) $sql .= ' LIMIT ' . (int)$args['take'] . (!empty($args['skip']) ? ' OFFSET ' . (int)$args['skip'] : '');
        elseif (!empty($args['skip'])) $sql .= ' LIMIT 18446744073709551615 OFFSET ' . (int)$args['skip'];
        $out = [];
        foreach ($this->orm->db->select($sql, $params) as $row) {
            $r = [];
            foreach ($by as $f) $r[$f] = $this->orm->fromDb($this->model, $f, $row[$f]);
            $out[] = $r + $this->aggregateResult($row, $args);
        }
        return $out;
    }

    /** @return list<string> */
    private function aggregateColumns(array $args, string $a): array
    {
        $cols = [];
        foreach (self::AGG as $key => $fn) {
            foreach ((array)($args[$key] ?? []) as $f => $on) {
                if ($on) $cols[] = "$fn(`$a`.`$f`) AS `{$key}__$f`";
            }
        }
        if (isset($args['_count'])) {
            if ($args['_count'] === true) {
                $cols[] = 'COUNT(*) AS `_count___all`';
            } else {
                foreach ($args['_count'] as $f => $on) {
                    if (!$on) continue;
                    $cols[] = $f === '_all' ? 'COUNT(*) AS `_count___all`' : "COUNT(`$a`.`$f`) AS `_count__$f`";
                }
            }
        }
        if (!$cols && !isset($args['by'])) $cols[] = 'COUNT(*) AS `_count___all`';
        return $cols;
    }

    /** @param array<string,mixed> $row @return array<string,mixed> */
    private function aggregateResult(array $row, array $args): array
    {
        $out = [];
        foreach (self::AGG as $key => $_) {
            foreach ((array)($args[$key] ?? []) as $f => $on) {
                if (!$on) continue;
                $raw = $row["{$key}__$f"] ?? null;
                $type = $this->meta['fields'][$f]['t'];
                $out[$key][$f] = $raw === null ? null : match (true) {
                    $type === 'Decimal' => Dec::norm($raw),
                    $key === '_avg' => (float)$raw,
                    in_array($type, ['Int', 'BigInt'], true) => (int)$raw,
                    $type === 'Float' => (float)$raw,
                    $type === 'DateTime' => $this->orm->fromDb($this->model, $f, $raw),
                    default => $raw,
                };
            }
        }
        if (isset($args['_count'])) {
            if ($args['_count'] === true) {
                $out['_count'] = (int)($row['_count___all'] ?? 0);
            } else {
                foreach ($args['_count'] as $f => $on) if ($on) $out['_count'][$f] = (int)($row[$f === '_all' ? '_count___all' : "_count__$f"] ?? 0);
            }
        } elseif (!isset($args['by']) && !array_filter(array_intersect_key($args, self::AGG))) {
            $out['_count'] = ['_all' => (int)($row['_count___all'] ?? 0)];
        }
        return $out;
    }

    private function groupOrder(mixed $orderBy, string $a, array $by): string
    {
        if (!$orderBy) return '';
        $terms = [];
        foreach ((is_array($orderBy) && array_is_list($orderBy)) ? $orderBy : [$orderBy] as $item) {
            foreach ($item as $key => $dir) {
                if (isset(self::AGG[$key])) {
                    foreach ($dir as $f => $d) $terms[] = self::AGG[$key] . "(`$a`.`$f`) " . (strtolower((string)$d) === 'desc' ? 'DESC' : 'ASC');
                } elseif ($key === '_count') {
                    foreach ($dir as $f => $d) $terms[] = ($f === '_all' ? 'COUNT(*)' : "COUNT(`$a`.`$f`)") . ' ' . (strtolower((string)$d) === 'desc' ? 'DESC' : 'ASC');
                } else {
                    $terms[] = "`$a`.`$key` " . (strtolower((string)$dir) === 'desc' ? 'DESC' : 'ASC');
                }
            }
        }
        return implode(', ', $terms);
    }

    /** having: [field => [_sum|_count|_avg|_min|_max => [op => value]]] */
    private function having(array $having, string $a, array &$params): string
    {
        $conds = [];
        foreach ($having as $f => $aggs) {
            foreach ($aggs as $agg => $filters) {
                $fn = $agg === '_count' ? 'COUNT' : self::AGG[$agg];
                $expr = $f === '_all' ? 'COUNT(*)' : "$fn(`$a`.`$f`)";
                foreach ($filters as $op => $x) {
                    $sql = ['gt' => '>', 'gte' => '>=', 'lt' => '<', 'lte' => '<=', 'equals' => '=', 'not' => '<>'][$op] ?? null;
                    if ($sql === null) throw new \InvalidArgumentException("Unsupported having operator $op");
                    $params[] = $x;
                    $conds[] = "$expr $sql ?";
                }
            }
        }
        return $conds ? implode(' AND ', $conds) : '1=1';
    }
}
