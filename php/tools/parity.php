<?php
declare(strict_types=1);

/**
 * Parity check: calls the NestJS API and the PHP API with the same requests on
 * the same database and reports every difference in status or JSON.
 *
 *   php tools/parity.php [--node=http://127.0.0.1:4000] [--php=http://127.0.0.1:8080]
 *                        [--only=customers] [--email=admin@ipcms.dev] [--password=...] [-v]
 *
 * Read-only: it sends GET requests only (the endpoint list is tools/endpoints.php).
 * Object keys are compared irrespective of order; arrays are compared in order
 * first, and a list that differs only in order is reported as such.
 */

$opts = getopt('v', ['node::', 'php::', 'only::', 'email::', 'password::', 'max::']);
$node = rtrim($opts['node'] ?? 'http://127.0.0.1:4000', '/');
$php = rtrim($opts['php'] ?? 'http://127.0.0.1:8080/api/backend', '/');
$only = $opts['only'] ?? null;
$verbose = isset($opts['v']);
$email = $opts['email'] ?? 'admin@ipcms.dev';
$password = $opts['password'] ?? 'ChangeMe123!';
$maxDiffs = (int)($opts['max'] ?? 6);

function http(string $method, string $url, ?string $token = null, ?array $json = null): array
{
    $ch = curl_init($url);
    $headers = ['Accept: application/json'];
    if ($token) $headers[] = "Authorization: Bearer $token";
    $opts = [CURLOPT_RETURNTRANSFER => true, CURLOPT_CUSTOMREQUEST => $method, CURLOPT_TIMEOUT => 60, CURLOPT_HEADER => false];
    if ($json !== null) {
        $headers[] = 'Content-Type: application/json';
        $opts[CURLOPT_POSTFIELDS] = json_encode($json);
    }
    $opts[CURLOPT_HTTPHEADER] = $headers;
    curl_setopt_array($ch, $opts);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    $decoded = ($body !== false && $body !== '') ? json_decode($body, true) : null;
    return ['status' => $status, 'json' => $decoded, 'raw' => $body === false ? $err : $body];
}

function login(string $base, string $email, string $password): string
{
    $r = http('POST', $base . '/auth/login', null, ['email' => $email, 'password' => $password]);
    if (empty($r['json']['accessToken'])) {
        fwrite(STDERR, "Login failed at $base: HTTP {$r['status']} {$r['raw']}\n");
        exit(2);
    }
    return $r['json']['accessToken'];
}

/** Keys whose values legitimately differ between two calls. */
const VOLATILE = ['timestamp', 'receivedAt', 'generatedAt', 'now', 'serverTime'];

function canon(mixed $v, string $path = ''): mixed
{
    if (is_array($v)) {
        if (array_is_list($v)) return array_map(fn ($x) => canon($x, $path . '[]'), $v);
        ksort($v);
        $out = [];
        foreach ($v as $k => $x) {
            if (in_array($k, VOLATILE, true)) continue;
            $out[$k] = canon($x, "$path.$k");
        }
        return $out;
    }
    return $v;
}

/** @return list<string> human-readable differences */
function diff(mixed $a, mixed $b, string $path, int $limit, bool &$orderOnly): array
{
    if ($a === $b) return [];
    $out = [];
    if (is_array($a) && is_array($b)) {
        if (array_is_list($a) && array_is_list($b)) {
            if (count($a) !== count($b)) return ["$path: list length node=" . count($a) . ' php=' . count($b)];
            $sa = array_map('json_encode', $a);
            $sb = array_map('json_encode', $b);
            $x = $sa;
            $y = $sb;
            sort($x);
            sort($y);
            if ($x === $y) {
                $orderOnly = true;
                return ["$path: same items, different order"];
            }
            foreach ($a as $i => $item) {
                foreach (diff($item, $b[$i], "{$path}[$i]", $limit, $orderOnly) as $d) {
                    $out[] = $d;
                    if (count($out) >= $limit) return $out;
                }
            }
            return $out;
        }
        $keys = array_unique(array_merge(array_keys($a), array_keys($b)));
        foreach ($keys as $k) {
            if (!array_key_exists($k, $a)) $out[] = "$path.$k: missing in node (php=" . short($b[$k]) . ')';
            elseif (!array_key_exists($k, $b)) $out[] = "$path.$k: missing in php (node=" . short($a[$k]) . ')';
            else foreach (diff($a[$k], $b[$k], "$path.$k", $limit, $orderOnly) as $d) $out[] = $d;
            if (count($out) >= $limit) return $out;
        }
        return $out;
    }
    return ["$path: node=" . short($a) . ' php=' . short($b)];
}

function short(mixed $v): string
{
    $s = json_encode($v, JSON_UNESCAPED_UNICODE);
    return strlen($s) > 90 ? substr($s, 0, 90) . '…' : $s;
}

$nodeToken = login($node, $email, $password);
$phpToken = login($php, $email, $password);

/** Fetches from Node, for endpoint lists that need real ids. */
$fetchNode = function (string $path) use ($node, $nodeToken) {
    return http('GET', $node . $path, $nodeToken)['json'];
};

$endpoints = (require __DIR__ . '/endpoints.php')($fetchNode);

$ok = 0;
$bad = 0;
$orderOnly = 0;
foreach ($endpoints as $path) {
    if ($only !== null && !str_contains($path, $only)) continue;
    $n = http('GET', $node . $path, $nodeToken);
    $p = http('GET', $php . $path, $phpToken);
    if ($n['status'] !== $p['status']) {
        $bad++;
        echo "DIFF  $path  status node={$n['status']} php={$p['status']}\n";
        if ($verbose) echo '      php body: ' . substr((string)$p['raw'], 0, 300) . "\n";
        continue;
    }
    $flag = false;
    $diffs = diff(canon($n['json']), canon($p['json']), '', $maxDiffs, $flag);
    if (!$diffs) {
        $ok++;
        if ($verbose) echo "OK    $path\n";
        continue;
    }
    if ($flag && !array_filter($diffs, fn ($d) => !str_contains($d, 'different order'))) {
        $orderOnly++;
        echo "ORDER $path  " . count($diffs) . " list(s) in a different order\n";
        continue;
    }
    $bad++;
    echo "DIFF  $path\n";
    foreach ($diffs as $d) echo "      $d\n";
}
printf("\n%d identical, %d order-only, %d different\n", $ok, $orderOnly, $bad);
exit($bad ? 1 : 0);
