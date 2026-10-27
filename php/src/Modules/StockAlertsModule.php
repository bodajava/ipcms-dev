<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Services\StockAlerts;
use Ipcms\Support\Env;
use Ipcms\Support\Hooks;
use Ipcms\Support\Page;

/** Stock alerts (manual §11): the alert center, its settings, and the cron sweep. */
final class StockAlertsModule
{
    /** Constant-time comparison that does not leak the secret's length. */
    private static function secretMatches(?string $given, string $expected): bool
    {
        if ($given === null || $given === '') return false;
        return hash_equals(hash('sha256', $expected, true), hash('sha256', $given, true));
    }

    /** Nest's bare `new XException()` body has no "error" key. */
    private static function bare(int $status, string $message): HttpException
    {
        return new HttpException($status, ['statusCode' => $status, 'message' => $message]);
    }

    public static function register(Router $r): void
    {
        // The hourly sweep rides on the notification bell's poll, as in the Node API.
        Hooks::onPoll(fn () => StockAlerts::maybeSweep());

        $r->get('/stock-alerts', fn (Request $req) => StockAlerts::list($req->query), ['perm' => ['stockAlerts.read'], 'query' => Page::RULES + [
            'status' => 'opt|enum:StockAlertStatus', 'kind' => 'opt|enum:StockAlertKind', 'warehouseId' => 'opt|uuid', 'productId' => 'opt|uuid',
        ]]);
        $r->get('/stock-alerts/summary', fn () => StockAlerts::summary(), ['perm' => ['stockAlerts.read']]);
        $r->get('/stock-alerts/settings', fn () => StockAlerts::settings(), ['perm' => ['stockAlerts.read']]);
        $r->patch('/stock-alerts/settings', fn (Request $req) => StockAlerts::updateSettings($req->body), [
            'perm' => ['stockAlerts.configure'],
            'body' => ['expiryWarningDays' => 'opt|int|min:1|max:365', 'stockDigestHour' => 'opt|int|min:0|max:23'],
        ]);
        $r->post('/stock-alerts/refresh', fn () => StockAlerts::refresh(), ['perm' => ['stockAlerts.acknowledge'], 'rate' => [6, 60], 'status' => 200]);

        // For a cron job on hosts that have one; absent CRON_SECRET the route does not exist.
        $r->post('/stock-alerts/sweep', function (Request $req) {
            $expected = Env::get('CRON_SECRET');
            if (!$expected) throw self::bare(404, 'Not Found');
            if (!self::secretMatches($req->header('x-cron-secret'), $expected)) throw self::bare(401, 'Unauthorized');
            return StockAlerts::sweep();
        }, ['public' => true, 'rate' => [6, 60], 'status' => 200]);

        // The same sweep for Vercel Cron, which can only send a GET with `Authorization: Bearer $CRON_SECRET`.
        $r->get('/stock-alerts/sweep', function (Request $req) {
            $expected = Env::get('CRON_SECRET');
            if (!$expected) throw self::bare(404, 'Not Found');
            $auth = $req->header('authorization');
            $token = $auth !== null && str_starts_with($auth, 'Bearer ') ? substr($auth, 7) : null;
            if (!self::secretMatches($token, $expected)) throw self::bare(401, 'Unauthorized');
            return StockAlerts::sweep();
        }, ['public' => true, 'rate' => [6, 60]]);

        $r->patch('/stock-alerts/:id/acknowledge', fn (Request $req) => StockAlerts::acknowledge($req->param('id'), $req->body, $req->user), [
            'perm' => ['stockAlerts.acknowledge'], 'body' => ['note' => 'opt|string|max:500'],
        ]);
    }
}
