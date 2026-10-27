<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Services\Costing;

final class PlanningModule
{
    private static function costing(): Costing
    {
        return App::service(Costing::class);
    }

    private static function plan(string $inspectionId): ?array
    {
        return App::orm()->treatmentPlan->findUnique([
            'where' => ['inspectionId' => $inspectionId],
            'include' => [
                'items' => ['orderBy' => ['order' => 'asc'], 'include' => ['pestType' => true]],
                'inspection' => ['select' => [
                    'reference' => true, 'site' => ['select' => ['name' => true]], 'customer' => ['select' => ['name' => true]],
                ]],
            ],
        ]);
    }

    /** Replaces the plan wholesale: a half-updated plan would be read as agreed. One plan per inspection. */
    private static function savePlan(string $inspectionId, array $dto): array
    {
        $orm = App::orm();
        if (!$orm->inspection->findUnique(['where' => ['id' => $inspectionId]])) throw HttpException::notFound('Inspection not found');
        if (count($dto['items']) === 0) throw HttpException::badRequest('A plan needs at least one intervention');

        $existing = $orm->treatmentPlan->findUnique(['where' => ['inspectionId' => $inspectionId]]);
        $reference = $existing['reference'] ?? App::reference()->next('treatmentPlan');

        return $orm->transaction(function (Orm $tx) use ($inspectionId, $dto, $existing, $reference) {
            if ($existing) $tx->treatmentPlanItem->deleteMany(['where' => ['planId' => $existing['id']]]);
            $items = [];
            foreach ($dto['items'] as $i => $item) $items[] = $item + ['order' => $i + 1];
            $summary = array_key_exists('summary', $dto) ? ['summary' => $dto['summary']] : [];
            return $tx->treatmentPlan->upsert([
                'where' => ['inspectionId' => $inspectionId],
                'create' => ['inspectionId' => $inspectionId, 'reference' => $reference] + $summary + ['items' => ['create' => $items]],
                'update' => $summary + ['items' => ['create' => $items]],
                'include' => ['items' => ['orderBy' => ['order' => 'asc']]],
            ]);
        });
    }

    private static function agreePlan(string $inspectionId): array
    {
        $orm = App::orm();
        $plan = $orm->treatmentPlan->findUnique(['where' => ['inspectionId' => $inspectionId]]);
        if (!$plan) throw HttpException::notFound('No plan for this inspection');
        return $orm->treatmentPlan->update(['where' => ['id' => $plan['id']], 'data' => ['agreedAt' => Orm::now()]]);
    }

    /** Books a re-treatment against the visit being redone; it inherits site, contract and service. */
    private static function createRetreatment(array $dto): array
    {
        $orm = App::orm();
        $original = $orm->visit->findUnique(['where' => ['id' => $dto['visitId']], 'include' => ['site' => true]]);
        if (!$original) throw HttpException::notFound('Visit not found');

        if (!empty($dto['complaintId'])) {
            $complaint = $orm->complaint->findUnique(['where' => ['id' => $dto['complaintId']]]);
            if (!$complaint) throw HttpException::notFound('Complaint not found');
            if ($complaint['siteId'] && $complaint['siteId'] !== $original['siteId']) {
                throw HttpException::badRequest('That complaint is against a different site');
            }
        }

        return App::reference()->withReference('visit', fn (string $reference) => $orm->visit->create([
            'data' => array_filter([
                'reference' => $reference,
                'siteId' => $original['siteId'],
                'contractId' => $original['contractId'],
                'serviceTypeId' => $original['serviceTypeId'],
                'projectId' => $original['projectId'],
                'technicianId' => $dto['technicianId'] ?? $original['technicianId'],
                'kind' => 'RE_TREATMENT',
                'scheduledAt' => Orm::now(),
                'retreatmentOfId' => $original['id'],
                'causedByComplaintId' => $dto['complaintId'] ?? null,
                'retreatmentReason' => $dto['reason'],
            ], fn ($v) => $v !== null),
            'include' => [
                'site' => ['select' => ['id' => true, 'name' => true]],
                'retreatmentOf' => ['select' => ['id' => true, 'reference' => true]],
            ],
        ]));
    }

    /** §14: what rework cost, and what caused it. */
    private static function retreatmentReport(): array
    {
        $visits = App::orm()->visit->findMany([
            'where' => ['kind' => 'RE_TREATMENT'],
            'orderBy' => ['scheduledAt' => 'desc'],
            'include' => [
                'site' => ['select' => ['name' => true, 'customer' => ['select' => ['name' => true]]]],
                'retreatmentOf' => ['select' => ['reference' => true]],
                'causedByComplaint' => ['select' => ['reference' => true, 'subject' => true]],
                'workOrder' => ['select' => ['id' => true]],
            ],
        ]);
        $rows = [];
        foreach ($visits as $v) {
            $cost = $v['workOrder'] ? self::costing()->jobCost($v['workOrder']['id']) : null;
            $rows[] = [
                'reference' => $v['reference'], 'status' => $v['status'], 'scheduledAt' => $v['scheduledAt'],
                'customer' => $v['site']['customer']['name'], 'site' => $v['site']['name'],
                'redoing' => $v['retreatmentOf']['reference'] ?? null, 'complaint' => $v['causedByComplaint']['reference'] ?? null,
                'reason' => $v['retreatmentReason'], 'cost' => $cost['total'] ?? null,
                'costIncomplete' => count($cost['missing'] ?? []) > 0,
            ];
        }
        return $rows;
    }

    public static function register(Router $r): void
    {
        $r->get('/inspections/:id/plan', fn (Request $req) => self::plan($req->param('id')), ['perm' => ['planning.readPlan']]);

        $r->post('/inspections/:id/plan', fn (Request $req) => self::savePlan($req->param('id'), $req->body), [
            'perm' => ['planning.writePlan'],
            'body' => [
                'summary' => 'opt|string',
                'items' => ['req|arr', 'of' => [
                    'kind' => 'req|enum:InterventionKind', 'description' => 'req|string|min:3', 'owner' => 'opt|enum:InterventionOwner',
                    'frequency' => 'opt|string', 'pestTypeId' => 'opt|uuid',
                ]],
            ],
        ]);

        $r->post('/inspections/:id/plan/agree', fn (Request $req) => self::agreePlan($req->param('id')), ['perm' => ['planning.agreePlan']]);

        $r->post('/retreatments', fn (Request $req) => self::createRetreatment($req->body), [
            'perm' => ['planning.createRetreatment'],
            'body' => ['visitId' => 'req|uuid', 'reason' => 'req|string|min:5', 'complaintId' => 'opt|uuid', 'technicianId' => 'opt|uuid'],
        ]);

        $r->get('/reports/retreatments', fn () => self::retreatmentReport(), ['perm' => ['reports.retreatments']]);
        $r->get('/reports/job-cost/:workOrderId', fn (Request $req) => self::costing()->jobCost($req->param('workOrderId')), ['perm' => ['reports.profitability']]);
        $r->get('/reports/customer-profitability/:customerId', fn (Request $req) => self::costing()->customerProfitability($req->param('customerId')), ['perm' => ['reports.profitability']]);
        $r->get('/reports/contract-profitability/:contractId', fn (Request $req) => self::costing()->contractProfitability($req->param('contractId')), ['perm' => ['reports.profitability']]);
        $r->get('/reports/project-profitability/:projectId', fn (Request $req) => self::costing()->projectProfitability($req->param('projectId')), ['perm' => ['reports.profitability']]);
    }
}
