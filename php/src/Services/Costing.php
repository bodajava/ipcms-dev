<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Orm\Orm;
use Ipcms\Support\Dec;
use Ipcms\Support\HrDates;

/**
 * What a job cost to carry out (port of planning/costing.service.ts):
 * cost = materials (quantity x batch unit cost, else product cost) + labour
 * (hours worked x technician rate). Overhead is not allocated; a missing input
 * makes the result incomplete, never zero.
 */
final class Costing
{
    public function __construct(private readonly Orm $orm)
    {
    }

    private static function ms(\DateTimeInterface $d): int
    {
        return $d->getTimestamp() * 1000 + (int)$d->format('v');
    }

    public function jobCost(string $workOrderId): ?array
    {
        $wo = $this->orm->workOrder->findUnique([
            'where' => ['id' => $workOrderId],
            'include' => [
                'materials' => ['include' => ['batch' => ['include' => ['product' => true]]]],
                'visit' => ['include' => ['technician' => true]],
            ],
        ]);
        if (!$wo) return null;

        $missing = [];
        $materials = '0';
        foreach ($wo['materials'] as $m) {
            $unitCost = $m['batch']['unitCost'] ?? $m['batch']['product']['unitCost'];
            if ($unitCost === null) {
                $missing[] = $m['batch']['product']['nameEn'];
                continue;
            }
            $materials = Dec::add($materials, Dec::mul($m['quantity'], $unitCost));
        }

        $hours = ($wo['startedAt'] && $wo['completedAt']) ? (self::ms($wo['completedAt']) - self::ms($wo['startedAt'])) / 3600000 : null;
        $tech = $wo['visit']['technician'] ?? null;
        $rate = $tech['hourlyRate'] ?? null;
        $labour = '0';
        if ($hours === null) {
            $missing[] = 'worked hours';
        } elseif ($rate === null) {
            $missing[] = $tech ? "{$tech['fullName']} hourly rate" : 'technician';
        } else {
            $labour = Dec::mul(Dec::norm(sprintf('%.4F', $hours)), $rate);
        }

        return [
            'workOrderId' => $wo['id'],
            'reference' => $wo['reference'],
            'materials' => $materials,
            'labour' => $labour,
            'total' => Dec::add($materials, $labour),
            'hours' => $hours === null ? null : HrDates::jsNumber((float)sprintf('%.2F', $hours)),
            'missing' => $missing,
        ];
    }

    public function customerProfitability(string $customerId): ?array
    {
        $customer = $this->orm->customer->findUnique(['where' => ['id' => $customerId], 'select' => ['id' => true, 'name' => true, 'code' => true]]);
        if (!$customer) return null;
        return ['customer' => $customer] + $this->scoped(['customerId' => $customerId], ['visit' => ['site' => ['customerId' => $customerId]]]);
    }

    public function contractProfitability(string $contractId): ?array
    {
        $c = $this->orm->contract->findUnique(['where' => ['id' => $contractId], 'select' => ['id' => true, 'reference' => true, 'customer' => ['select' => ['name' => true]]]]);
        if (!$c) return null;
        return ['subject' => ['id' => $c['id'], 'code' => $c['reference'], 'name' => $c['customer']['name']]]
            + $this->scoped(['contractId' => $contractId], ['visit' => ['contractId' => $contractId]]);
    }

    public function projectProfitability(string $projectId): ?array
    {
        $p = $this->orm->project->findUnique(['where' => ['id' => $projectId], 'select' => ['id' => true, 'reference' => true, 'name' => true]]);
        if (!$p) return null;
        return ['subject' => ['id' => $p['id'], 'code' => $p['reference'], 'name' => $p['name']]]
            + $this->scoped(['projectId' => $projectId], ['visit' => ['projectId' => $projectId]]);
    }

    private function scoped(array $invoiceWhere, array $workOrderWhere): array
    {
        $invoices = $this->orm->invoice->findMany(['where' => $invoiceWhere, 'select' => ['subtotal' => true]]);
        $revenue = Dec::sum(array_map(fn ($i) => $i['subtotal'], $invoices));
        $workOrders = $this->orm->workOrder->findMany(['where' => $workOrderWhere, 'select' => ['id' => true]]);
        $cost = '0';
        $incomplete = [];
        foreach ($workOrders as $wo) {
            $jc = $this->jobCost($wo['id']);
            if (!$jc) continue;
            $cost = Dec::add($cost, $jc['total']);
            if ($jc['missing']) $incomplete[] = $jc['reference'];
        }
        $margin = Dec::sub($revenue, $cost);
        return [
            'revenue' => $revenue,
            'cost' => $cost,
            'contributionMargin' => $margin,
            'marginPercent' => Dec::gt($revenue, 0) ? HrDates::jsNumber((float)Dec::round(Dec::mul(Dec::div($margin, $revenue), 100), 1)) : null,
            'jobsCosted' => count($workOrders),
            'jobsWithMissingCosts' => $incomplete,
        ];
    }
}
