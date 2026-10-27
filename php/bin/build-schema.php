<?php
/**
 * Turns backend/prisma/schema.prisma into src/Generated/schema.php, the model
 * metadata the PHP data layer (src/Orm) is driven by: tables, scalar fields
 * and their types/defaults, relations with their foreign keys, and unique keys.
 *
 *   php bin/build-schema.php
 *
 * The output is committed, so a host without CLI access never runs this.
 */
declare(strict_types=1);

$root = dirname(__DIR__);
$source = $argv[1] ?? $root . '/../backend/prisma/schema.prisma';
$target = $root . '/src/Generated/schema.php';

$text = file_get_contents($source);
if ($text === false) {
    fwrite(STDERR, "Cannot read $source\n");
    exit(1);
}

// Drop comments. No default value in this schema contains "//".
$lines = [];
foreach (preg_split('/\R/', $text) as $line) {
    $pos = strpos($line, '//');
    if ($pos !== false) $line = substr($line, 0, $pos);
    $lines[] = rtrim($line);
}

$enums = [];
$models = [];
$current = null; // ['kind' => 'model'|'enum'|'other', 'name' => ..]

foreach ($lines as $line) {
    if ($current === null) {
        if (preg_match('/^(model|enum|generator|datasource|type)\s+(\w+)\s*\{/', $line, $m)) {
            $current = ['kind' => $m[1], 'name' => $m[2]];
            if ($m[1] === 'enum') $enums[$m[2]] = [];
            if ($m[1] === 'model') $models[$m[2]] = ['name' => $m[2], 'raw' => [], 'block' => []];
        }
        continue;
    }
    if (trim($line) === '}') {
        $current = null;
        continue;
    }
    $t = trim($line);
    if ($t === '') continue;
    if ($current['kind'] === 'enum') {
        $enums[$current['name']][] = preg_split('/\s+/', $t)[0];
    } elseif ($current['kind'] === 'model') {
        if (str_starts_with($t, '@@')) $models[$current['name']]['block'][] = $t;
        else $models[$current['name']]['raw'][] = $t;
    }
}

$scalarTypes = ['String', 'Int', 'Float', 'Boolean', 'DateTime', 'Decimal', 'Json', 'BigInt', 'Bytes'];

/** Splits "a, b" respecting brackets and quotes. */
function splitTop(string $s): array
{
    $out = [];
    $depth = 0;
    $quote = false;
    $buf = '';
    for ($i = 0, $n = strlen($s); $i < $n; $i++) {
        $c = $s[$i];
        if ($c === '"') $quote = !$quote;
        if (!$quote) {
            if ($c === '(' || $c === '[') $depth++;
            if ($c === ')' || $c === ']') $depth--;
            if ($c === ',' && $depth === 0) {
                $out[] = trim($buf);
                $buf = '';
                continue;
            }
        }
        $buf .= $c;
    }
    if (trim($buf) !== '') $out[] = trim($buf);
    return $out;
}

/** "[a, b]" => ['a','b'] */
function fieldList(string $s): array
{
    $s = trim($s);
    $s = trim($s, '[]');
    return array_values(array_filter(array_map('trim', explode(',', $s)), fn($x) => $x !== ''));
}

/** Extracts the argument text of @name(...) from an attribute string, or null. */
function attrArgs(string $attrs, string $name): ?string
{
    if (!preg_match('/@' . preg_quote($name, '/') . '(\(|\b)/', $attrs, $m, PREG_OFFSET_CAPTURE)) return null;
    $start = $m[0][1] + strlen($m[0][0]);
    if ($m[1][0] !== '(') return '';
    $depth = 1;
    $quote = false;
    $buf = '';
    for ($i = $start, $n = strlen($attrs); $i < $n; $i++) {
        $c = $attrs[$i];
        if ($c === '"') $quote = !$quote;
        if (!$quote) {
            if ($c === '(') $depth++;
            if ($c === ')') {
                $depth--;
                if ($depth === 0) return $buf;
            }
        }
        $buf .= $c;
    }
    return $buf;
}

function parseDefault(string $expr, string $type, array $enums): array
{
    $expr = trim($expr);
    if ($expr === 'uuid()') return ['uuid'];
    if ($expr === 'cuid()') return ['uuid'];
    if ($expr === 'now()') return ['now'];
    if ($expr === 'autoincrement()') return ['auto'];
    if ($expr === 'true') return ['value', true];
    if ($expr === 'false') return ['value', false];
    if (preg_match('/^"(.*)"$/s', $expr, $m)) {
        $v = stripcslashes($m[1]);
        if ($type === 'Json') return ['value', json_decode($v, true)];
        return ['value', $v];
    }
    if (is_numeric($expr)) {
        return ['value', $type === 'Int' ? (int)$expr : ($type === 'Decimal' ? $expr : (float)$expr)];
    }
    if (isset($enums[$type])) return ['value', $expr];
    return ['value', $expr];
}

// Pass 1: fields.
$out = [];
foreach ($models as $name => $m) {
    $fields = [];
    $rels = [];
    $uniques = [];
    $pk = null;
    foreach ($m['raw'] as $raw) {
        if (!preg_match('/^(\w+)\s+(\w+)(\[\]|\?)?\s*(.*)$/', $raw, $f)) continue;
        [$_, $fname, $ftype, $mod, $attrs] = $f + [3 => ''];
        $isList = ($mod ?? '') === '[]';
        $isOpt = ($mod ?? '') === '?';
        $isModel = isset($models[$ftype]);
        if ($isModel) {
            $rel = attrArgs($attrs, 'relation');
            $relName = null;
            $fk = [];
            $ref = [];
            $onDelete = null;
            if ($rel !== null) {
                foreach (splitTop($rel) as $part) {
                    if (preg_match('/^"([^"]*)"$/', $part, $q)) $relName = $q[1];
                    elseif (preg_match('/^name:\s*"([^"]*)"$/', $part, $q)) $relName = $q[1];
                    elseif (preg_match('/^fields:\s*(\[.*\])$/', $part, $q)) $fk = fieldList($q[1]);
                    elseif (preg_match('/^references:\s*(\[.*\])$/', $part, $q)) $ref = fieldList($q[1]);
                    elseif (preg_match('/^onDelete:\s*(\w+)$/', $part, $q)) $onDelete = $q[1];
                }
            }
            $rels[$fname] = [
                'model' => $ftype,
                'list' => $isList,
                'opt' => $isOpt,
                'name' => $relName,
                'fk' => $fk,
                'ref' => $ref,
                'onDelete' => $onDelete,
            ];
            continue;
        }
        $isEnum = isset($enums[$ftype]);
        if (!$isEnum && !in_array($ftype, $scalarTypes, true)) {
            fwrite(STDERR, "Unknown type $ftype on $name.$fname\n");
            exit(1);
        }
        $field = ['t' => $isEnum ? 'Enum' : $ftype, 'opt' => $isOpt];
        if ($isEnum) $field['enum'] = $ftype;
        if ($isList) $field['list'] = true;
        $d = attrArgs($attrs, 'default');
        if ($d !== null) $field['default'] = parseDefault($d, $ftype, $enums);
        if (attrArgs($attrs, 'updatedAt') !== null) $field['updatedAt'] = true;
        $db = attrArgs($attrs, 'db.Decimal');
        if ($db !== null) {
            $parts = array_map('trim', explode(',', $db));
            $field['scale'] = (int)($parts[1] ?? 0);
        }
        if (attrArgs($attrs, 'id') !== null) {
            $pk = [$fname];
            $uniques[] = [$fname];
        }
        if (attrArgs($attrs, 'unique') !== null) $uniques[] = [$fname];
        $fields[$fname] = $field;
    }
    foreach ($m['block'] as $b) {
        if (preg_match('/^@@unique\(\s*(\[[^\]]*\])/', $b, $q)) $uniques[] = fieldList($q[1]);
        if (preg_match('/^@@id\(\s*(\[[^\]]*\])/', $b, $q)) {
            $pk = fieldList($q[1]);
            $uniques[] = $pk;
        }
    }
    $out[$name] = ['table' => $name, 'pk' => $pk, 'fields' => $fields, 'rels' => $rels, 'unique' => $uniques];
}

// Pass 2: give every inverse relation its foreign keys by finding the owning
// side on the other model.
foreach ($out as $name => &$m) {
    foreach ($m['rels'] as $rname => &$r) {
        if ($r['fk']) {
            $r['owner'] = true;
            continue;
        }
        $r['owner'] = false;
        $candidates = [];
        foreach ($out[$r['model']]['rels'] as $oname => $o) {
            if ($o['model'] !== $name || !$o['fk']) continue;
            if ($r['name'] !== null && $o['name'] !== $r['name']) continue;
            if ($r['name'] === null && $o['name'] !== null) continue;
            $candidates[] = $oname;
        }
        if (count($candidates) !== 1) {
            fwrite(STDERR, "Cannot resolve inverse of $name.$rname on {$r['model']} (" . count($candidates) . " candidates)\n");
            exit(1);
        }
        $o = $out[$r['model']]['rels'][$candidates[0]];
        // For an inverse, "fk" are columns on the OTHER table and "ref" are
        // columns on THIS table.
        $r['fk'] = $o['fk'];
        $r['ref'] = $o['ref'];
        $r['inverse'] = $candidates[0];
    }
    unset($r);
}
unset($m);

$export = ['models' => $out, 'enums' => $enums];
$php = "<?php\n// Generated by bin/build-schema.php from backend/prisma/schema.prisma. Do not edit.\nreturn " . var_export($export, true) . ";\n";
if (!is_dir(dirname($target))) mkdir(dirname($target), 0777, true);
file_put_contents($target, $php);
printf("Wrote %s: %d models, %d enums\n", $target, count($out), count($enums));
