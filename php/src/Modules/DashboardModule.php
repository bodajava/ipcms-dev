<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Clock;
use Ipcms\Support\Dec;

/** The daily management board and management reports. Port of backend/src/dashboard/dashboard.module.ts. */
final class DashboardModule
{
    /** Number(query) with the service's default when the parameter is absent or empty. */
    private static function number(mixed $v, int $default): int
    {
        return ($v === null || $v === '' || !is_numeric($v)) ? $default : (int)$v;
    }

    private static function summary(): array
    {
        $orm = App::orm();
        $now = Orm::now();
        $dayStart = Clock::startOfDay($now);
        $dayEnd = $dayStart->modify('+86400 seconds');
        $in30 = $now->modify('+30 days');
        $in60 = $now->modify('+60 days');

        $visitsToday = $orm->visit->count(['where' => ['scheduledAt' => ['gte' => $dayStart, 'lt' => $dayEnd]]]);
        $overdueVisits = $orm->visit->count(['where' => ['scheduledAt' => ['lt' => $dayStart], 'status' => ['in' => ['SCHEDULED', 'IN_PROGRESS']]]]);
        $newInspections = $orm->inspection->count(['where' => ['status' => ['in' => ['SCHEDULED', 'IN_PROGRESS']]]]);
        $activeContracts = $orm->contract->count(['where' => ['status' => 'ACTIVE']]);
        $expiringContracts = $orm->contract->count(['where' => ['status' => 'ACTIVE', 'endDate' => ['gte' => $now, 'lte' => $in30]]]);
        $openComplaints = $orm->complaint->count(['where' => ['status' => ['notIn' => ['CLOSED', 'RESOLVED']]]]);
        $awaitingReview = $orm->workOrder->count(['where' => ['status' => 'AWAITING_REVIEW']]);
        $receivables = $orm->invoice->findMany([
            'where' => ['status' => ['in' => ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE']]],
            'select' => ['total' => true, 'amountPaid' => true, 'dueDate' => true],
        ]);
        $expiringBatches = $orm->productBatch->count(['where' => ['quantity' => ['gt' => 0], 'expiryDate' => ['not' => null, 'lte' => $in60]]]);
        $products = $orm->product->findMany([
            'where' => ['isActive' => true, 'reorderLevel' => ['gt' => 0]],
            'select' => ['reorderLevel' => true, 'batches' => ['select' => ['quantity' => true]]],
        ]);
        $techs = $orm->visit->findMany([
            'where' => ['status' => 'IN_PROGRESS', 'technicianId' => ['not' => null]],
            'select' => ['technicianId' => true],
            'distinct' => ['technicianId'],
        ]);

        $outstanding = $overdueAmount = '0';
        foreach ($receivables as $i) {
            $due = Dec::sub($i['total'], $i['amountPaid']);
            $outstanding = Dec::add($outstanding, $due);
            if ($i['dueDate'] < $now) $overdueAmount = Dec::add($overdueAmount, $due);
        }
        $lowStock = 0;
        foreach ($products as $p) {
            $qty = Dec::sum(array_map(fn ($b) => $b['quantity'], $p['batches']));
            if (Dec::lte($qty, $p['reorderLevel'])) $lowStock++;
        }

        return [
            'visitsToday' => $visitsToday,
            'overdueVisits' => $overdueVisits,
            'newInspections' => $newInspections,
            'activeContracts' => $activeContracts,
            'expiringContracts' => $expiringContracts,
            'openComplaints' => $openComplaints,
            'awaitingReview' => $awaitingReview,
            'outstandingAmount' => $outstanding,
            'overdueAmount' => $overdueAmount,
            'lowStockCount' => $lowStock,
            'expiringBatches' => $expiringBatches,
            'techniciansOnDuty' => count($techs),
        ];
    }

    public static function register(Router $r): void
    {
        $r->get('/dashboard/summary', fn (Request $req) => self::summary(), ['perm' => ['dashboard.view']]);

        $r->get('/dashboard/recent-visits', function (Request $req) {
            $limit = self::number($req->query['limit'] ?? null, 8);
            return App::orm()->visit->findMany([
                'take' => $limit, 'orderBy' => ['scheduledAt' => 'desc'],
                'include' => [
                    'site' => ['include' => ['customer' => ['select' => ['id' => true, 'name' => true]]]],
                    'serviceType' => ['select' => ['nameEn' => true, 'nameAr' => true]],
                    'technician' => ['select' => ['id' => true, 'fullName' => true]],
                ],
            ]);
        }, ['perm' => ['dashboard.view']]);

        $r->get('/dashboard/revenue', function (Request $req) {
            $orm = App::orm();
            $days = self::number($req->query['days'] ?? null, 30);
            $since = Orm::now()->modify("-$days days");
            $invoiced = $orm->invoice->aggregate([
                'where' => ['issueDate' => ['gte' => $since], 'status' => ['not' => 'CANCELLED']],
                '_sum' => ['total' => true], '_count' => true,
            ]);
            $collected = $orm->payment->aggregate(['where' => ['paidAt' => ['gte' => $since]], '_sum' => ['amount' => true], '_count' => true]);
            $completed = $orm->visit->count(['where' => ['scheduledAt' => ['gte' => $since], 'status' => 'COMPLETED']]);
            return [
                'windowDays' => $days,
                'invoicedTotal' => $invoiced['_sum']['total'] ?? '0',
                'invoiceCount' => $invoiced['_count'],
                'collectedTotal' => $collected['_sum']['amount'] ?? '0',
                'paymentCount' => $collected['_count'],
                'completedVisits' => $completed,
            ];
        }, ['perm' => ['dashboard.revenue']]);

        $r->get('/dashboard/technician-performance', function (Request $req) {
            $orm = App::orm();
            $days = self::number($req->query['days'] ?? null, 30);
            $since = Orm::now()->modify("-$days days");
            $rows = $orm->visit->groupBy([
                'by' => ['technicianId', 'status'],
                'where' => ['scheduledAt' => ['gte' => $since], 'technicianId' => ['not' => null]],
                '_count' => true,
            ]);
            $byTech = [];
            foreach ($rows as $row) {
                $e = $byTech[$row['technicianId']] ?? ['completed' => 0, 'total' => 0];
                $e['total'] += $row['_count'];
                if ($row['status'] === 'COMPLETED') $e['completed'] += $row['_count'];
                $byTech[$row['technicianId']] = $e;
            }
            $users = $orm->user->findMany(['where' => ['id' => ['in' => array_keys($byTech)]], 'select' => ['id' => true, 'fullName' => true]]);
            return array_map(fn ($u) => ['technicianId' => $u['id'], 'fullName' => $u['fullName']] + $byTech[$u['id']], $users);
        }, ['perm' => ['dashboard.technicianPerformance']]);
    }
}
