<?php
declare(strict_types=1);

namespace Ipcms\Orm;

/**
 * Turns Prisma-style `where` and `orderBy` arguments into SQL fragments.
 *
 * Relation filters become EXISTS subqueries, so they compose with everything
 * else and never multiply rows. Table aliases are `t0`, `t1`, ... allocated per
 * call tree.
 */
final class Query
{
    private int $aliasSeq = 0;

    public function __construct(private readonly Orm $orm)
    {
    }

    public function alias(): string
    {
        return 't' . ($this->aliasSeq++);
    }

    private static function q(string $ident): string
    {
        return '`' . $ident . '`';
    }

    /** A single object is wrapped in a list; a list stays one. */
    private static function listify(mixed $v): array
    {
        if (!is_array($v)) return [$v];
        return array_is_list($v) ? $v : [$v];
    }

    /** @param array<string,mixed> $where */
    public function where(string $model, array $where, string $alias, array &$params): string
    {
        $meta = $this->orm->meta($model);
        $parts = [];
        foreach ($where as $key => $val) {
            if ($key === 'AND') {
                foreach (self::listify($val) as $sub) {
                    if (!is_array($sub) || $sub === []) continue;
                    $parts[] = '(' . $this->where($model, $sub, $alias, $params) . ')';
                }
                continue;
            }
            if ($key === 'OR') {
                $subs = array_filter(self::listify($val), fn ($s) => is_array($s));
                if (!$subs) {
                    $parts[] = '1=0';
                    continue;
                }
                $or = [];
                foreach ($subs as $sub) $or[] = '(' . ($sub === [] ? '1=1' : $this->where($model, $sub, $alias, $params)) . ')';
                $parts[] = '(' . implode(' OR ', $or) . ')';
                continue;
            }
            if ($key === 'NOT') {
                foreach (self::listify($val) as $sub) {
                    if (!is_array($sub) || $sub === []) continue;
                    $parts[] = 'NOT (' . $this->where($model, $sub, $alias, $params) . ')';
                }
                continue;
            }
            if (isset($meta['fields'][$key])) {
                $parts[] = $this->scalar($model, $key, $val, $alias, $params);
                continue;
            }
            if (isset($meta['rels'][$key])) {
                $parts[] = $this->relation($model, $key, $val, $alias, $params);
                continue;
            }
            // Compound unique selector, e.g. roleId_permissionKey => [...].
            $compound = null;
            foreach ($meta['unique'] as $cols) {
                if (count($cols) > 1 && implode('_', $cols) === $key) $compound = $cols;
            }
            if ($compound !== null && is_array($val)) {
                foreach ($compound as $col) $parts[] = $this->scalar($model, $col, $val[$col] ?? null, $alias, $params);
                continue;
            }
            throw new \InvalidArgumentException("Unknown filter field $model.$key");
        }
        return $parts ? implode(' AND ', $parts) : '1=1';
    }

    private function scalar(string $model, string $field, mixed $v, string $alias, array &$params): string
    {
        $col = self::q($alias) . '.' . self::q($field);
        if ($v === null) return "$col IS NULL";
        if (!is_array($v)) {
            $params[] = $this->orm->toDb($model, $field, $v);
            return "$col = ?";
        }
        $subs = [];
        foreach ($v as $op => $x) {
            switch ($op) {
                case 'equals':
                    if ($x === null) {
                        $subs[] = "$col IS NULL";
                    } else {
                        $params[] = $this->orm->toDb($model, $field, $x);
                        $subs[] = "$col = ?";
                    }
                    break;
                case 'not':
                    if ($x === null) {
                        $subs[] = "$col IS NOT NULL";
                    } elseif (is_array($x)) {
                        $subs[] = 'NOT (' . $this->scalar($model, $field, $x, $alias, $params) . ')';
                    } else {
                        $params[] = $this->orm->toDb($model, $field, $x);
                        $subs[] = "$col <> ?";
                    }
                    break;
                case 'in':
                    $list = array_values((array)$x);
                    if (!$list) {
                        $subs[] = '1=0';
                        break;
                    }
                    foreach ($list as $item) $params[] = $this->orm->toDb($model, $field, $item);
                    $subs[] = "$col IN (" . implode(',', array_fill(0, count($list), '?')) . ')';
                    break;
                case 'notIn':
                    $list = array_values((array)$x);
                    if (!$list) {
                        $subs[] = '1=1';
                        break;
                    }
                    foreach ($list as $item) $params[] = $this->orm->toDb($model, $field, $item);
                    $subs[] = "$col NOT IN (" . implode(',', array_fill(0, count($list), '?')) . ')';
                    break;
                case 'lt':
                case 'lte':
                case 'gt':
                case 'gte':
                    $params[] = $this->orm->toDb($model, $field, $x);
                    $subs[] = $col . ' ' . ['lt' => '<', 'lte' => '<=', 'gt' => '>', 'gte' => '>='][$op] . ' ?';
                    break;
                case 'contains':
                case 'startsWith':
                case 'endsWith':
                    $esc = addcslashes((string)$x, '%_\\');
                    $params[] = match ($op) {
                        'contains' => "%$esc%",
                        'startsWith' => "$esc%",
                        default => "%$esc",
                    };
                    $subs[] = "$col LIKE ?";
                    break;
                case 'mode':
                    break; // the default collations are case-insensitive already
                default:
                    throw new \InvalidArgumentException("Unsupported filter $model.$field.$op");
            }
        }
        return $subs ? '(' . implode(' AND ', $subs) . ')' : '1=1';
    }

    /** Join condition between an alias of the parent and an alias of the related table. */
    private function joinCond(array $rel, string $parentAlias, string $relAlias): string
    {
        $conds = [];
        foreach ($rel['fk'] as $i => $fk) {
            $ref = $rel['ref'][$i];
            if ($rel['owner']) $conds[] = self::q($relAlias) . '.' . self::q($ref) . ' = ' . self::q($parentAlias) . '.' . self::q($fk);
            else $conds[] = self::q($relAlias) . '.' . self::q($fk) . ' = ' . self::q($parentAlias) . '.' . self::q($ref);
        }
        return implode(' AND ', $conds);
    }

    private function relation(string $model, string $rname, mixed $val, string $alias, array &$params): string
    {
        $rel = $this->orm->meta($model)['rels'][$rname];
        $rm = $rel['model'];
        $table = self::q($this->orm->meta($rm)['table']);

        if ($rel['list']) {
            $parts = [];
            foreach ((array)$val as $mode => $sub) {
                $t = $this->alias();
                $join = $this->joinCond($rel, $alias, $t);
                $cond = is_array($sub) && $sub !== [] ? $this->where($rm, $sub, $t, $params) : '1=1';
                $parts[] = match ($mode) {
                    'some' => "EXISTS (SELECT 1 FROM $table " . self::q($t) . " WHERE $join AND ($cond))",
                    'none' => "NOT EXISTS (SELECT 1 FROM $table " . self::q($t) . " WHERE $join AND ($cond))",
                    'every' => "NOT EXISTS (SELECT 1 FROM $table " . self::q($t) . " WHERE $join AND NOT ($cond))",
                    default => throw new \InvalidArgumentException("Unsupported list filter $model.$rname.$mode"),
                };
            }
            return $parts ? implode(' AND ', $parts) : '1=1';
        }

        // To-one.
        if ($val === null) {
            if ($rel['owner']) {
                $nulls = array_map(fn ($fk) => self::q($alias) . '.' . self::q($fk) . ' IS NULL', $rel['fk']);
                return '(' . implode(' AND ', $nulls) . ')';
            }
            $t = $this->alias();
            return 'NOT EXISTS (SELECT 1 FROM ' . $table . ' ' . self::q($t) . ' WHERE ' . $this->joinCond($rel, $alias, $t) . ')';
        }
        $is = $val;
        $isNot = null;
        if (is_array($val) && (array_key_exists('is', $val) || array_key_exists('isNot', $val))) {
            $is = $val['is'] ?? null;
            $isNot = $val['isNot'] ?? null;
            if (!array_key_exists('is', $val)) $is = false;
        }
        $parts = [];
        if ($is !== false) {
            if ($is === null) {
                $parts[] = $this->relation($model, $rname, null, $alias, $params);
            } else {
                $t = $this->alias();
                $cond = $is === [] ? '1=1' : $this->where($rm, $is, $t, $params);
                $parts[] = 'EXISTS (SELECT 1 FROM ' . $table . ' ' . self::q($t) . ' WHERE ' . $this->joinCond($rel, $alias, $t) . " AND ($cond))";
            }
        }
        if ($isNot !== null || (is_array($val) && array_key_exists('isNot', $val))) {
            if ($isNot === null) {
                $t = $this->alias();
                $parts[] = 'EXISTS (SELECT 1 FROM ' . $table . ' ' . self::q($t) . ' WHERE ' . $this->joinCond($rel, $alias, $t) . ')';
            } else {
                $t = $this->alias();
                $cond = $isNot === [] ? '1=1' : $this->where($rm, $isNot, $t, $params);
                $parts[] = 'NOT EXISTS (SELECT 1 FROM ' . $table . ' ' . self::q($t) . ' WHERE ' . $this->joinCond($rel, $alias, $t) . " AND ($cond))";
            }
        }
        return $parts ? implode(' AND ', $parts) : '1=1';
    }

    // --- ordering ---------------------------------------------------------

    /** @return string "ORDER BY ..." or "" */
    public function order(string $model, mixed $orderBy, string $alias, array &$params): string
    {
        if ($orderBy === null || $orderBy === [] || $orderBy === false) return '';
        $exprs = [];
        foreach (self::listify($orderBy) as $item) {
            if (!is_array($item)) continue;
            foreach ($item as $key => $dir) $this->orderTerm($model, $key, $dir, $alias, $params, $exprs);
        }
        return $exprs ? 'ORDER BY ' . implode(', ', $exprs) : '';
    }

    private function orderTerm(string $model, string $key, mixed $dir, string $alias, array &$params, array &$exprs): void
    {
        $meta = $this->orm->meta($model);
        if ($key === '_count') {
            foreach ($dir as $rname => $d) {
                $rel = $meta['rels'][$rname];
                $t = $this->alias();
                $expr = '(SELECT COUNT(*) FROM ' . self::q($this->orm->meta($rel['model'])['table']) . ' ' . self::q($t) . ' WHERE ' . $this->joinCond($rel, $alias, $t) . ')';
                $exprs[] = $expr . ' ' . self::dir($d);
            }
            return;
        }
        if (isset($meta['fields'][$key])) {
            $col = self::q($alias) . '.' . self::q($key);
            if (is_array($dir)) {
                $sort = self::dir($dir['sort'] ?? 'asc');
                $nulls = $dir['nulls'] ?? null;
                if ($nulls === 'last') $exprs[] = "($col IS NULL) ASC";
                elseif ($nulls === 'first') $exprs[] = "($col IS NULL) DESC";
                $exprs[] = "$col $sort";
            } else {
                $exprs[] = "$col " . self::dir($dir);
            }
            return;
        }
        if (isset($meta['rels'][$key])) {
            $rel = $meta['rels'][$key];
            $rm = $rel['model'];
            foreach ($dir as $sub => $d) {
                $t = $this->alias();
                $inner = [];
                $this->orderTerm($rm, $sub, $d, $t, $params, $inner);
                foreach ($inner as $expr) {
                    // "expr DIR" -> a scalar subquery on the related row, then DIR.
                    if (preg_match('/^(.*) (ASC|DESC)$/s', $expr, $m)) {
                        $exprs[] = '(SELECT ' . $m[1] . ' FROM ' . self::q($this->orm->meta($rm)['table']) . ' ' . self::q($t) . ' WHERE ' . $this->joinCond($rel, $alias, $t) . ' LIMIT 1) ' . $m[2];
                    }
                }
            }
            return;
        }
        throw new \InvalidArgumentException("Unknown orderBy field $model.$key");
    }

    private static function dir(mixed $d): string
    {
        return strtolower((string)$d) === 'desc' ? 'DESC' : 'ASC';
    }
}
