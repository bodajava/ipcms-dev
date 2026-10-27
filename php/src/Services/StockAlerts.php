<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Modules\NotificationsModule;
use Ipcms\Orm\Orm;
use Ipcms\Orm\PrismaError;
use Ipcms\Support\Dec;
use Ipcms\Support\Env;
use Ipcms\Support\Hooks;
use Ipcms\Support\Log;
use Ipcms\Support\Page;

/**
 * Stock alerts (manual §11): refresh() compares what should be alerting now
 * (low stock, expiring/expired batches, negative balances, ledger drift) with
 * the live alert rows and creates, escalates or resolves them. There is no
 * in-process scheduler: stock-changing operations refresh the products they
 * touched after they commit, and a full sweep runs at most hourly from the
 * bell's poll, from bin/cron.php (cPanel cron) or from the CRON_SECRET routes.
 * (The Node API ran the post-commit refresh in the background; here it runs
 * inline, which leaves the same rows behind.)
 */
final class StockAlerts
{
    private const DAY = 86400.0;
    private const FLAP_WINDOW = '-1 day';
    public const DEFAULT_EXPIRY_WARNING_DAYS = 60;
    public const DEFAULT_DIGEST_HOUR = 7;
    private const RANK = ['LOW' => 0, 'MEDIUM' => 1, 'HIGH' => 2, 'CRITICAL' => 3];
    private const LIVE = ['OPEN', 'ACKNOWLEDGED'];
    private const KIND_TITLES = [
        'NEGATIVE_STOCK' => ['ar' => 'رصيد سالب', 'en' => 'Negative stock'],
        'EXPIRED' => ['ar' => 'منتهي الصلاحية', 'en' => 'Expired stock'],
        'LEDGER_DRIFT' => ['ar' => 'اختلاف الرصيد عن السجل', 'en' => 'Balance differs from the ledger'],
        'LOW_STOCK' => ['ar' => 'مخزون منخفض', 'en' => 'Low stock'],
        'WAREHOUSE_LOW_STOCK' => ['ar' => 'مخزون منخفض في مخزن', 'en' => 'Low stock in a warehouse'],
        'EXPIRING' => ['ar' => 'قارب على الانتهاء', 'en' => 'Expiring soon'],
    ];

    private static function secs(\DateTimeInterface $d): float
    {
        return (float)$d->format('U.u');
    }

    private static function iso(\DateTimeInterface $d): string
    {
        return \DateTimeImmutable::createFromInterface($d)->setTimezone(Orm::utc())->format('Y-m-d\TH:i:s.v\Z');
    }

    // --- settings -----------------------------------------------------------

    public static function settings(): array
    {
        $s = App::orm()->companySettings->findUnique([
            'where' => ['id' => 'singleton'],
            'select' => ['expiryWarningDays' => true, 'stockDigestHour' => true, 'timezone' => true],
        ]);
        return [
            'expiryWarningDays' => $s['expiryWarningDays'] ?? self::DEFAULT_EXPIRY_WARNING_DAYS,
            'stockDigestHour' => $s === null ? self::DEFAULT_DIGEST_HOUR : ($s['stockDigestHour'] ?? null),
            'timezone' => $s['timezone'] ?? Env::get('TZ') ?? 'Africa/Cairo',
        ];
    }

    public static function updateSettings(array $dto): array
    {
        $orm = App::orm();
        $existing = $orm->companySettings->findUnique(['where' => ['id' => 'singleton'], 'select' => ['id' => true]]);
        // The row is written by the setup wizard; before that there is nothing to attach a policy to.
        if (!$existing) throw HttpException::badRequest('Finish the setup wizard first');
        $data = [];
        if (isset($dto['expiryWarningDays'])) $data['expiryWarningDays'] = $dto['expiryWarningDays'];
        if (array_key_exists('stockDigestHour', $dto)) $data['stockDigestHour'] = $dto['stockDigestHour'];
        $orm->companySettings->update(['where' => ['id' => 'singleton'], 'data' => $data]);
        // A new window changes what counts as expiring, so re-evaluate now.
        try {
            self::refresh();
        } catch (\Throwable $e) {
            self::logFailure($e);
        }
        return self::settings();
    }

    // --- evaluation ---------------------------------------------------------

    public static function lowStockSeverity(string $onHand): string
    {
        return Dec::lte($onHand, 0) ? 'HIGH' : 'MEDIUM';
    }

    /** @return array{kind:string,severity:string} */
    public static function expirySeverity(\DateTimeInterface $expiry, \DateTimeInterface $now): array
    {
        if (self::secs($expiry) < self::secs($now)) return ['kind' => 'EXPIRED', 'severity' => 'HIGH'];
        $days = (self::secs($expiry) - self::secs($now)) / self::DAY;
        return ['kind' => 'EXPIRING', 'severity' => $days <= 14 ? 'HIGH' : 'MEDIUM'];
    }

    /**
     * Everything that should be alerting now, keyed by dedupeKey.
     *
     * @param array{productIds?:list<string>} $scope
     * @return array<string,array<string,mixed>>
     */
    public static function evaluate(array $scope = [], ?\DateTimeImmutable $now = null): array
    {
        $now ??= Orm::now();
        $orm = App::orm();
        $productIds = $scope['productIds'] ?? null;
        $productFilter = $productIds !== null ? ['productId' => ['in' => $productIds]] : [];
        $days = (int)self::settings()['expiryWarningDays'];
        $horizon = $now->modify("+$days days");

        $balances = $orm->productBatch->groupBy([
            'by' => ['productId', 'warehouseId'], 'where' => $productFilter + ['warehouse' => ['isActive' => true]], '_sum' => ['quantity' => true],
        ]);
        $products = $orm->product->findMany([
            'where' => ['isActive' => true] + ($productIds !== null ? ['id' => ['in' => $productIds]] : []),
            'select' => [
                'id' => true, 'reorderLevel' => true,
                'warehouseLevels' => ['where' => ['warehouse' => ['isActive' => true]], 'select' => ['warehouseId' => true, 'reorderLevel' => true]],
            ],
        ]);
        $negative = $orm->productBatch->findMany([
            'where' => $productFilter + ['quantity' => ['lt' => 0]],
            'select' => ['id' => true, 'productId' => true, 'warehouseId' => true, 'quantity' => true],
        ]);
        $expiring = $orm->productBatch->findMany([
            'where' => $productFilter + [
                'quantity' => ['gt' => 0], 'expiryDate' => ['not' => null, 'lte' => $horizon],
                'product' => ['isActive' => true], 'warehouse' => ['isActive' => true],
            ],
            'select' => ['id' => true, 'productId' => true, 'warehouseId' => true, 'quantity' => true, 'expiryDate' => true],
        ]);

        $byProduct = [];
        $byLocation = [];
        foreach ($balances as $row) {
            $qty = $row['_sum']['quantity'] ?? '0';
            $byProduct[$row['productId']] = Dec::add($byProduct[$row['productId']] ?? '0', $qty);
            $byLocation[$row['productId'] . ':' . $row['warehouseId']] = $qty;
        }

        $out = [];
        $put = function (array $c) use (&$out) {
            $out[$c['dedupeKey']] = $c;
        };

        foreach ($products as $p) {
            $total = $byProduct[$p['id']] ?? '0';
            $hasReorder = Dec::gt($p['reorderLevel'], 0);
            // A product with no reorder level never warns while it dwindles, but it must still be
            // reported once it has run out. "Was stocked" means it has batch rows.
            $ranOut = !$hasReorder && isset($byProduct[$p['id']]) && Dec::lte($total, 0);
            if (($hasReorder && Dec::lte($total, $p['reorderLevel'])) || $ranOut) {
                $put([
                    'dedupeKey' => "low:{$p['id']}", 'kind' => 'LOW_STOCK', 'severity' => self::lowStockSeverity($total),
                    'productId' => $p['id'], 'warehouseId' => null, 'batchId' => null,
                    'quantity' => $total, 'threshold' => $p['reorderLevel'], 'expiryDate' => null,
                ]);
            }
            foreach ($p['warehouseLevels'] as $level) {
                if (!Dec::gt($level['reorderLevel'], 0)) continue;
                // No batch row there at all is a balance of zero, not "no data".
                $bal = $byLocation["{$p['id']}:{$level['warehouseId']}"] ?? '0';
                if (Dec::lte($bal, $level['reorderLevel'])) {
                    $put([
                        'dedupeKey' => "wlow:{$p['id']}:{$level['warehouseId']}", 'kind' => 'WAREHOUSE_LOW_STOCK', 'severity' => self::lowStockSeverity($bal),
                        'productId' => $p['id'], 'warehouseId' => $level['warehouseId'], 'batchId' => null,
                        'quantity' => $bal, 'threshold' => $level['reorderLevel'], 'expiryDate' => null,
                    ]);
                }
            }
        }

        foreach ($negative as $b) {
            $put([
                'dedupeKey' => "neg:{$b['id']}", 'kind' => 'NEGATIVE_STOCK', 'severity' => 'CRITICAL',
                'productId' => $b['productId'], 'warehouseId' => $b['warehouseId'], 'batchId' => $b['id'],
                'quantity' => $b['quantity'], 'threshold' => '0', 'expiryDate' => null,
            ]);
        }

        foreach ($expiring as $b) {
            if (!$b['expiryDate']) continue;
            $x = self::expirySeverity($b['expiryDate'], $now);
            $put([
                'dedupeKey' => ($x['kind'] === 'EXPIRED' ? 'expd' : 'exp') . ":{$b['id']}", 'kind' => $x['kind'], 'severity' => $x['severity'],
                'productId' => $b['productId'], 'warehouseId' => $b['warehouseId'], 'batchId' => $b['id'],
                'quantity' => $b['quantity'], 'threshold' => null, 'expiryDate' => $b['expiryDate'],
            ]);
        }

        // Ledger drift is a full-sweep check: it reads the whole ledger.
        if ($productIds === null) {
            $sums = $orm->stockMovement->groupBy(['by' => ['batchId'], '_sum' => ['quantity' => true]]);
            $batches = $orm->productBatch->findMany(['select' => ['id' => true, 'productId' => true, 'warehouseId' => true, 'quantity' => true]]);
            $ledger = [];
            foreach ($sums as $s) $ledger[$s['batchId']] = $s['_sum']['quantity'] ?? '0';
            foreach ($batches as $b) {
                $expected = $ledger[$b['id']] ?? '0';
                if (!Dec::eq($expected, $b['quantity'])) {
                    $put([
                        'dedupeKey' => "drift:{$b['id']}", 'kind' => 'LEDGER_DRIFT', 'severity' => 'HIGH',
                        'productId' => $b['productId'], 'warehouseId' => $b['warehouseId'], 'batchId' => $b['id'],
                        'quantity' => $b['quantity'], 'threshold' => $expected, 'expiryDate' => null,
                    ]);
                }
            }
        }
        return $out;
    }

    /**
     * Brings the alert rows in line with evaluate(). With `productIds` only those products are
     * looked at (after a stock movement); without, everything, including the ledger drift check.
     *
     * @param array{productIds?:list<string>} $scope
     * @return array{created:int,reopened:int,escalated:int,resolved:int,open:int}
     */
    public static function refresh(array $scope = [], ?\DateTimeImmutable $now = null): array
    {
        $now ??= Orm::now();
        $orm = App::orm();
        $candidates = self::evaluate($scope, $now);
        $productIds = $scope['productIds'] ?? null;
        $live = $orm->stockAlert->findMany(['where' => ['openKey' => ['not' => null]] + ($productIds !== null
            ? ['productId' => ['in' => $productIds], 'kind' => ['not' => 'LEDGER_DRIFT']]
            : [])]);
        $liveByKey = [];
        foreach ($live as $a) $liveByKey[$a['dedupeKey']] = $a;
        $result = ['created' => 0, 'reopened' => 0, 'escalated' => 0, 'resolved' => 0, 'open' => 0];
        $toNotify = [];

        foreach ($candidates as $c) {
            $snapshot = ['quantity' => $c['quantity'], 'threshold' => $c['threshold'], 'expiryDate' => $c['expiryDate'], 'lastSeenAt' => $now];
            $current = $liveByKey[$c['dedupeKey']] ?? null;
            if ($current) {
                $worse = self::RANK[$c['severity']] > self::RANK[$current['severity']];
                // Getting worse puts an acknowledged alert back in front of people.
                $orm->stockAlert->update(['where' => ['id' => $current['id']], 'data' => $snapshot + ['severity' => $c['severity']] + ($worse ? ['status' => 'OPEN'] : [])]);
                if ($worse) {
                    $result['escalated']++;
                    $toNotify[] = $current['id'];
                }
                continue;
            }

            // A condition that cleared and came straight back reopens its old row without notifying again.
            $recent = $orm->stockAlert->findFirst([
                'where' => ['dedupeKey' => $c['dedupeKey'], 'status' => 'RESOLVED', 'resolvedAt' => ['gte' => $now->modify(self::FLAP_WINDOW)]],
                'orderBy' => ['resolvedAt' => 'desc'],
            ]);
            try {
                if ($recent) {
                    $orm->stockAlert->update(['where' => ['id' => $recent['id']], 'data' => $snapshot + [
                        'severity' => $c['severity'], 'status' => 'OPEN', 'openKey' => $c['dedupeKey'], 'resolvedAt' => null,
                    ]]);
                    $result['reopened']++;
                } else {
                    $created = $orm->stockAlert->create(['data' => $snapshot + [
                        'kind' => $c['kind'], 'severity' => $c['severity'], 'dedupeKey' => $c['dedupeKey'], 'openKey' => $c['dedupeKey'],
                        'productId' => $c['productId'], 'warehouseId' => $c['warehouseId'], 'batchId' => $c['batchId'], 'firstSeenAt' => $now,
                    ]]);
                    $result['created']++;
                    $toNotify[] = $created['id'];
                }
            } catch (PrismaError $e) {
                // Another request raised the same alert a moment ago: the unique openKey kept it to one row.
                if ($e->prismaCode !== 'P2002') throw $e;
            }
        }

        foreach ($live as $a) {
            if (isset($candidates[$a['dedupeKey']])) continue;
            $orm->stockAlert->update(['where' => ['id' => $a['id']], 'data' => ['status' => 'RESOLVED', 'openKey' => null, 'resolvedAt' => $now]]);
            $result['resolved']++;
        }

        $result['open'] = $orm->stockAlert->count(['where' => ['status' => 'OPEN']]);
        if ($toNotify) {
            try {
                self::notifyAlerts($toNotify);
            } catch (\Throwable $e) {
                self::logFailure($e);
            }
        }
        // (The Node API pushed a realtime "stock-alerts:changed" hint here; the bell polls instead.)
        return $result;
    }

    /** Re-evaluates the touched products' alerts once a stock write has landed; never throws into the request. */
    public static function refreshAfterCommit(array $productIds): void
    {
        $ids = array_values(array_unique(array_filter($productIds)));
        if (!$ids) return;
        try {
            self::refresh(['productIds' => $ids]);
        } catch (\Throwable $e) {
            self::logFailure($e);
        }
    }

    // --- recipients ---------------------------------------------------------

    /** @return list<array{id:string,branchId:?string,role:string}> active users who hold a permission */
    private static function holders(string $key): array
    {
        $users = App::orm()->user->findMany(['where' => ['isActive' => true], 'select' => ['id' => true, 'branchId' => true, 'role' => ['select' => ['name' => true]]]]);
        $out = [];
        foreach ($users as $u) {
            if (App::permissions()->has(['sub' => $u['id'], 'role' => $u['role']['name']], $key)) {
                $out[] = ['id' => $u['id'], 'branchId' => $u['branchId'], 'role' => $u['role']['name']];
            }
        }
        return $out;
    }

    public static function isRecipient(array $user, ?string $warehouseBranchId): bool
    {
        return !($warehouseBranchId && $user['branchId'] && $user['branchId'] !== $warehouseBranchId);
    }

    /** Stock-alert subscribers plus whoever does purchasing. */
    private static function recipients(): array
    {
        $byId = [];
        foreach (self::holders('stockAlerts.notify') as $u) $byId[$u['id']] = $u;
        foreach (self::holders('procurement.write') as $u) $byId[$u['id']] = $u;
        return array_values($byId);
    }

    private static function alertInclude(): array
    {
        return [
            'product' => ['select' => ['nameEn' => true, 'nameAr' => true, 'unit' => true]],
            'warehouse' => ['select' => ['name' => true, 'branchId' => true]],
            'batch' => ['select' => ['batchNo' => true]],
        ];
    }

    private static function notifyAlerts(array $alertIds): void
    {
        $alerts = App::orm()->stockAlert->findMany(['where' => ['id' => ['in' => $alertIds]], 'include' => self::alertInclude()]);
        $recipients = self::recipients();
        foreach ($alerts as $a) {
            $to = array_filter($recipients, fn ($u) => self::isRecipient($u, $a['warehouse']['branchId'] ?? null));
            NotificationsModule::notify(array_map(fn ($u) => $u['id'], $to), [
                'kind' => 'STOCK_ALERT', 'stockAlertId' => $a['id'], 'href' => "/stock-alerts?focus={$a['id']}",
                'params' => [
                    'alertKind' => $a['kind'], 'severity' => $a['severity'], 'productNameEn' => $a['product']['nameEn'],
                    'productNameAr' => $a['product']['nameAr'], 'unit' => $a['product']['unit'], 'warehouse' => $a['warehouse']['name'] ?? '',
                    'batch' => $a['batch']['batchNo'] ?? '', 'quantity' => $a['quantity'] ?? '', 'threshold' => $a['threshold'] ?? '',
                    'expiryDate' => $a['expiryDate'] ? self::iso($a['expiryDate']) : '',
                ],
            ]);
        }
    }

    // --- sweeps -------------------------------------------------------------

    /** At most once an hour across every process: a full refresh, the digest when due, and notification clean-up. */
    public static function maybeSweep(?\DateTimeImmutable $now = null): void
    {
        $now ??= Orm::now();
        try {
            $hourKey = 'stock-alerts:sweep:' . substr(self::iso($now), 0, 13);
            if (App::kv()->incr($hourKey, 7200) !== 1) return;
            self::sweep($now);
        } catch (\Throwable $e) {
            self::logFailure($e);
        }
    }

    /**
     * The full sweep, also run by the cron endpoint and bin/cron.php. With $logUnsentMail (the
     * CLI cron) and no SMTP configured, the digests that would go out are written to the log
     * instead, once a day.
     */
    public static function sweep(?\DateTimeImmutable $now = null, bool $logUnsentMail = false): array
    {
        $now ??= Orm::now();
        $result = self::refresh([], $now);
        try {
            $digests = self::maybeSendDigest($now, $logUnsentMail);
        } catch (\Throwable $e) {
            self::logFailure($e);
            $digests = 0;
        }
        try {
            $purged = NotificationsModule::purgeOld($now);
        } catch (\Throwable) {
            $purged = 0;
        }
        return $result + ['digests' => $digests, 'purged' => $purged];
    }

    /** @return array{date:string,hour:int} the local date and hour in the company's zone */
    public static function localClock(\DateTimeImmutable $now, string $timeZone): array
    {
        try {
            $local = $now->setTimezone(new \DateTimeZone($timeZone));
            return ['date' => $local->format('Y-m-d'), 'hour' => (int)$local->format('G')];
        } catch (\Throwable) {
            return ['date' => $now->format('Y-m-d'), 'hour' => (int)$now->format('G')];
        }
    }

    /**
     * Once a day, at or after the digest hour: one email per opted-in user. Returns how many
     * digests were handed to the relay (or, with $logUnsentMail and no SMTP, written to the log).
     */
    public static function maybeSendDigest(?\DateTimeImmutable $now = null, bool $logUnsentMail = false): int
    {
        $now ??= Orm::now();
        $mail = App::mail();
        $live = $mail->isConfigured();
        // Without SMTP a request does nothing, and the day's digest stays owed until it is set up.
        if (!$live && !$logUnsentMail) return 0;
        $settings = self::settings();
        if ($settings['stockDigestHour'] === null) return 0;
        $clock = self::localClock($now, (string)$settings['timezone']);
        if ($clock['hour'] < $settings['stockDigestHour']) return 0;
        // A log-only run claims its own key, so it neither repeats every hour nor uses up the real day.
        $dayKey = ($live ? 'stock-digest:' : 'stock-digest-unsent:') . $clock['date'];
        if (App::kv()->incr($dayKey, 172800) !== 1) return 0;

        $orm = App::orm();
        $users = $orm->user->findMany([
            'where' => ['isActive' => true, 'emailDigest' => true],
            'select' => ['id' => true, 'email' => true, 'fullName' => true, 'branchId' => true, 'role' => ['select' => ['name' => true]]],
        ]);
        $alerts = $orm->stockAlert->findMany([
            'where' => ['status' => ['in' => self::LIVE]], 'orderBy' => [['severity' => 'desc'], ['lastSeenAt' => 'desc']], 'include' => self::alertInclude(),
        ]);
        if (!$alerts) return 0;

        $sent = 0;
        foreach ($users as $u) {
            $caller = ['sub' => $u['id'], 'role' => $u['role']['name']];
            $hears = App::permissions()->has($caller, 'stockAlerts.notify') || App::permissions()->has($caller, 'procurement.write');
            if (!$hears) continue;
            $mine = array_values(array_filter($alerts, fn ($a) => empty($a['warehouse']['branchId']) || !$u['branchId'] || $a['warehouse']['branchId'] === $u['branchId']));
            if (!$mine) continue;
            try {
                $mail->sendStockDigest($u['email'], self::digestGroups($mine), Env::get('APP_URL') ?: Env::get('CORS_ORIGIN'));
                $sent++;
            } catch (\Throwable $e) {
                // One bad address must not stop everyone else's digest.
                Log::write('warn', "Stock digest to {$u['email']} failed: " . $e->getMessage());
            }
        }
        return $sent;
    }

    /** The digest body: one group per kind, most serious first. */
    public static function digestGroups(array $alerts): array
    {
        $groups = [];
        foreach (self::KIND_TITLES as $kind => $t) {
            $lines = [];
            foreach ($alerts as $a) {
                if ($a['kind'] !== $kind) continue;
                $parts = [
                    "{$a['product']['nameAr']} / {$a['product']['nameEn']}",
                    $a['warehouse']['name'] ?? null,
                    $a['batch'] ? "#{$a['batch']['batchNo']}" : null,
                    $a['quantity'] !== null ? "{$a['quantity']} {$a['product']['unit']}" : null,
                    $a['threshold'] !== null && $kind !== 'NEGATIVE_STOCK' ? "≤ {$a['threshold']}" : null,
                    $a['expiryDate'] ? substr(self::iso($a['expiryDate']), 0, 10) : null,
                ];
                $lines[] = implode(' · ', array_filter($parts, fn ($p) => $p !== null && $p !== ''));
            }
            if ($lines) $groups[] = ['titleAr' => $t['ar'], 'titleEn' => $t['en'], 'lines' => $lines];
        }
        return $groups;
    }

    // --- the alert center ---------------------------------------------------

    public static function list(array $q): array
    {
        $p = Page::from($q);
        $where = [];
        foreach (['status', 'kind', 'warehouseId', 'productId'] as $k) if (!empty($q[$k])) $where[$k] = $q[$k];
        $orm = App::orm();
        $items = $orm->stockAlert->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize,
            // MySQL sorts an ENUM by declaration order, so desc is CRITICAL first.
            'orderBy' => [['severity' => 'desc'], ['lastSeenAt' => 'desc'], ['id' => 'asc']],
            'include' => [
                'product' => ['select' => ['id' => true, 'code' => true, 'nameEn' => true, 'nameAr' => true, 'unit' => true]],
                'warehouse' => ['select' => ['id' => true, 'code' => true, 'name' => true]],
                'batch' => ['select' => ['id' => true, 'batchNo' => true]],
                'acknowledgedBy' => ['select' => ['id' => true, 'fullName' => true]],
            ],
        ]);
        return $p->envelope($items, $orm->stockAlert->count(['where' => $where]));
    }

    public static function summary(): array
    {
        // Fire-and-forget as in Node: the sweep runs once this response has been sent.
        Hooks::defer(fn () => self::maybeSweep());
        $orm = App::orm();
        $schema = require dirname(__DIR__) . '/Generated/schema.php';
        $group = function (string $by) use ($orm): array {
            $m = [];
            foreach ($orm->stockAlert->groupBy(['by' => [$by], 'where' => ['status' => ['in' => self::LIVE]], '_count' => ['_all' => true]]) as $r) {
                $m[$r[$by]] = $r['_count']['_all'] ?? 0;
            }
            return $m;
        };
        $byStatus = $group('status');
        $byKind = $group('kind');
        $bySeverity = $group('severity');
        $fill = fn (array $values, array $m) => array_combine($values, array_map(fn ($v) => $m[$v] ?? 0, $values));
        return [
            'open' => $byStatus['OPEN'] ?? 0,
            'acknowledged' => $byStatus['ACKNOWLEDGED'] ?? 0,
            'byKind' => $fill($schema['enums']['StockAlertKind'], $byKind),
            'bySeverity' => $fill($schema['enums']['SeverityLevel'], $bySeverity),
        ];
    }

    public static function acknowledge(string $id, array $dto, array $user): ?array
    {
        $orm = App::orm();
        if (!$orm->stockAlert->findUnique(['where' => ['id' => $id]])) throw HttpException::notFound('Stock alert not found');
        $note = isset($dto['note']) ? trim($dto['note']) : '';
        $r = $orm->stockAlert->updateMany([
            'where' => ['id' => $id, 'status' => 'OPEN'],
            'data' => ['status' => 'ACKNOWLEDGED', 'acknowledgedAt' => Orm::now(), 'acknowledgedById' => $user['sub'], 'acknowledgeNote' => $note !== '' ? $note : null],
        ]);
        if ($r['count'] === 0) throw HttpException::badRequest('Only an open alert can be acknowledged');
        // Everyone told about it has been answered, so their bell clears too.
        $orm->notification->updateMany(['where' => ['stockAlertId' => $id, 'readAt' => null], 'data' => ['readAt' => Orm::now()]]);
        return $orm->stockAlert->findUnique(['where' => ['id' => $id]]);
    }

    private static function logFailure(\Throwable $e): void
    {
        error_log('Stock alert evaluation failed: ' . $e->getMessage());
    }
}
