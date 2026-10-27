<?php
declare(strict_types=1);

/**
 * Router script for PHP's built-in server (development only):
 *
 *   php -S 127.0.0.1:8080 -t public public/router.php
 *
 * It does what .htaccess does on Apache: sends /api/backend/* to the API,
 * redirects "/" to a locale, serves the exported frontend's files and its
 * /<locale>/<page>/index.html pages, and refuses uploaded signatures.
 */

$path = rawurldecode(parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');

if (str_starts_with($path, '/api/backend')) {
    require __DIR__ . '/index.php';
    return true;
}
if ($path === '/' || $path === '') {
    header('Location: /en/', true, 302);
    return true;
}
if (str_starts_with($path, '/uploads/signatures')) {
    http_response_code(404);
    return true;
}
$file = __DIR__ . $path;
if (is_file($file) && !str_ends_with($path, '.php')) return false; // let the server send it with the right type
if (is_dir($file) && is_file(rtrim($file, '/') . '/index.html')) {
    if (!str_ends_with($path, '/')) {
        header('Location: ' . $path . '/' . (isset($_SERVER['QUERY_STRING']) && $_SERVER['QUERY_STRING'] !== '' ? '?' . $_SERVER['QUERY_STRING'] : ''), true, 301);
        return true;
    }
    header('Content-Type: text/html; charset=utf-8');
    readfile(rtrim($file, '/') . '/index.html');
    return true;
}
http_response_code(404);
header('Content-Type: text/html; charset=utf-8');
if (is_file(__DIR__ . '/404.html')) readfile(__DIR__ . '/404.html');
else echo 'Not found';
return true;
