<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Kernel;

final class HealthModule
{
    public static function register(Router $r): void
    {
        $r->get('/health', function () {
            $database = false;
            try {
                App::orm()->raw('SELECT 1');
                $database = true;
            } catch (\Throwable $e) {
                Kernel::log($e);
            }
            return [
                'status' => $database ? 'ok' : 'degraded',
                'database' => $database,
                'timestamp' => gmdate('Y-m-d\TH:i:s.v\Z'),
            ];
        }, ['public' => true]);

        $r->post('/health/echo', fn (Request $req) => [
            'received' => $req->body,
            'receivedAt' => gmdate('Y-m-d\TH:i:s.v\Z'),
        ], ['public' => true]);
    }
}
