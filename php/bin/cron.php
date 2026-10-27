<?php
declare(strict_types=1);

/**
 * Scheduled jobs, for a host with cron (cPanel "Cron Jobs"):
 *
 *   php /home/USER/php/bin/cron.php
 *
 * Run it hourly. Every job is idempotent, the digest is claimed once a day, and
 * a second run that overlaps the first is skipped, so running it more often is
 * harmless.
 *
 *   bootstrap  the default chart of accounts + main cash box and the default leave
 *              types, when missing (the Node API did this when it booted)
 *   quotes     open quotes past their validity become EXPIRED, with a timeline event
 *   stock      the stock-alert sweep: re-evaluate every condition, notify, send the
 *              daily digest mail when due, purge old read notifications
 *              (what POST/GET /stock-alerts/sweep and Vercel Cron ran on Node)
 *   kv         lapsed rate-limit and OTP rows are deleted
 *
 * Options:  --only=quotes,stock   run just those jobs
 *           --list                print the job names
 *           -v, --verbose         also print the lines written to storage/logs/app.log
 *                                 (including the mail that would be sent when MAIL_HOST is unset)
 *           -h, --help
 *
 * Output is one line per job (redirect it to storage/logs/cron.log). Exit status
 * is 1 when a job failed, 0 otherwise.
 */

use Ipcms\App;
use Ipcms\Kernel;
use Ipcms\Modules\QuotesModule;
use Ipcms\Services\Leave;
use Ipcms\Services\StockAlerts;
use Ipcms\Support\ChartOfAccounts;
use Ipcms\Support\Log;

// Never answer a web request. Some hosts run cron through a CGI/LiteSpeed PHP binary, which is not
// "cli" but has no request method either, so that is what tells the two apart.
if (PHP_SAPI !== 'cli' && isset($_SERVER['REQUEST_METHOD'])) {
    http_response_code(404);
    exit;
}

$root = dirname(__DIR__);
require $root . '/src/autoload.php';
App::boot($root);

$opts = getopt('hv', ['only:', 'list', 'verbose', 'help']);
$jobs = [
    'bootstrap' => static function (): string {
        $accounts = ChartOfAccounts::ensure(App::orm());
        /** @var Leave $leave */
        $leave = App::service(Leave::class);
        return 'ledgerAccountsCreated=' . $accounts . ' leaveTypesCreated=' . $leave->ensureLeaveTypes();
    },
    'quotes' => static function (): string {
        $expired = 0;
        // expireStale() takes 500 at a time; a backlog needs a few passes.
        for ($pass = 0; $pass < 20; $pass++) {
            $n = QuotesModule::expireStale(true);
            $expired += $n;
            if ($n < 500) break;
        }
        return "expired=$expired";
    },
    'stock' => static function (): string {
        $r = StockAlerts::sweep(null, true);
        $out = [];
        foreach ($r as $k => $v) $out[] = "$k=$v";
        if (!App::mail()->isConfigured()) $out[] = 'mail=not-configured(MAIL_HOST unset: digests are logged, not delivered)';
        return implode(' ', $out);
    },
    'kv' => static fn (): string => 'purged=' . App::kv()->purgeExpired(),
];

if (isset($opts['h']) || isset($opts['help'])) {
    echo "Usage: php bin/cron.php [--only=bootstrap,quotes,stock,kv] [--list] [-v|--verbose]\n"
        . "Runs the scheduled jobs once (see the comment at the top of this file). Run it hourly from cron.\n";
    exit(0);
}
if (isset($opts['list'])) {
    echo implode("\n", array_keys($jobs)) . "\n";
    exit(0);
}
Log::$echo = isset($opts['v']) || isset($opts['verbose']);

$only = null;
if (isset($opts['only'])) {
    $only = array_values(array_filter(array_map('trim', explode(',', is_array($opts['only']) ? implode(',', $opts['only']) : (string)$opts['only']))));
    $unknown = array_diff($only, array_keys($jobs));
    if ($unknown) {
        fwrite(STDERR, 'Unknown job: ' . implode(', ', $unknown) . '. Jobs: ' . implode(', ', array_keys($jobs)) . "\n");
        exit(2);
    }
}

// One run at a time: a slow sweep must not be started again by the next cron tick.
$dir = $root . '/storage';
if (!is_dir($dir)) @mkdir($dir, 0775, true);
$lock = @fopen($dir . '/cron.lock', 'c');
if ($lock !== false && !flock($lock, LOCK_EX | LOCK_NB)) {
    echo '[' . gmdate('c') . "] skipped: the previous cron.php run is still going\n";
    exit(0);
}

// Fail once, clearly, when the database is unreachable instead of once per job.
try {
    App::orm()->raw('SELECT 1');
} catch (\Throwable $e) {
    Kernel::log($e);
    fwrite(STDERR, '[' . gmdate('c') . '] cannot reach the database: ' . $e->getMessage() . "\n");
    exit(1);
}

$failed = 0;
foreach ($jobs as $name => $job) {
    if ($only !== null && !in_array($name, $only, true)) continue;
    $t = hrtime(true);
    try {
        $summary = $job();
        $status = 'ok';
    } catch (\Throwable $e) {
        Kernel::log($e);
        $summary = get_class($e) . ': ' . $e->getMessage();
        $status = 'FAILED';
        $failed++;
    }
    $line = sprintf("[%s] %s %s %s (%d ms)\n", gmdate('c'), $name, $status, $summary, (int)((hrtime(true) - $t) / 1e6));
    if ($status === 'ok') echo $line;
    else fwrite(STDERR, $line);
}
exit($failed > 0 ? 1 : 0);
