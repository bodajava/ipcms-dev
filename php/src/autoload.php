<?php
declare(strict_types=1);

// PSR-4-style loader for the Ipcms\ namespace; no Composer needed, so the app
// runs on a host with FTP access only.
spl_autoload_register(static function (string $class): void {
    $prefix = 'Ipcms\\';
    if (!str_starts_with($class, $prefix)) return;
    $file = __DIR__ . '/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
    if (is_file($file)) require $file;
});
