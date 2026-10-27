<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Accounting;
use Ipcms\Support\Page;
use Ipcms\Support\QaScoring;

/** Service checklists (§15 قوائم فحص للخدمة) and safety incidents (§15 الحوادث). */
final class QualityModule
{
    private const PURPOSES = ['SERVICE', 'QA_AUDIT'];

    private static function itemsInclude(): array
    {
        return ['items' => ['orderBy' => ['order' => 'asc']]];
    }

    private static function itemRules(): array
    {
        return [
            'order' => 'req|int|min:1', 'promptEn' => 'req|string|min:2', 'promptAr' => 'req|string|min:2',
            'isCritical' => 'opt|bool', 'weight' => 'opt|int|min:1|max:10',
        ];
    }

    private static function templateRules(bool $partial): array
    {
        $req = $partial ? 'opt' : 'req';
        return [
            'code' => "$req|string|min:2", 'nameEn' => "$req|string|min:2", 'nameAr' => "$req|string|min:2",
            'purpose' => 'opt|enum:ChecklistPurpose', 'passMark' => 'opt|int|min:0|max:100',
            'items' => ["$req|arr", 'of' => self::itemRules()],
        ];
    }

    private static function updateTemplate(Request $req): array
    {
        $orm = App::orm();
        $id = $req->param('id');
        $existing = $orm->checklistTemplate->findUnique(['where' => ['id' => $id], 'include' => ['_count' => ['select' => ['answers' => true, 'audits' => true]]]]);
        if (!$existing) throw HttpException::notFound('Checklist template not found');
        $data = $req->body;
        $items = $data['items'] ?? null;
        unset($data['items']);
        // An audit's score was computed from these items and weights; editing them would silently re-grade it.
        if ($items !== null && ($existing['_count']['answers'] > 0 || $existing['_count']['audits'] > 0)) {
            throw HttpException::badRequest('A checklist that has recorded answers cannot have its items changed; create a new version');
        }
        return $orm->transaction(function (Orm $tx) use ($id, $data, $items) {
            if ($items !== null) $tx->checklistItem->deleteMany(['where' => ['templateId' => $id]]);
            return $tx->checklistTemplate->update([
                'where' => ['id' => $id],
                'data' => $data + ($items !== null ? ['items' => ['create' => $items]] : []),
                'include' => self::itemsInclude(),
            ]);
        });
    }

    /** One checklist recorded against a work order; answers are upserted per item. */
    private static function submitChecklist(Request $req): array
    {
        $orm = App::orm();
        $workOrderId = $req->param('id');
        $dto = $req->body;
        $wo = $orm->workOrder->findUnique(['where' => ['id' => $workOrderId]]);
        if (!$wo) throw HttpException::notFound('Work order not found');
        if (!$wo['completedAt']) throw HttpException::badRequest('The checklist is recorded once the job has been completed');
        $template = $orm->checklistTemplate->findUnique(['where' => ['id' => $dto['templateId']], 'include' => ['items' => true]]);
        if (!$template) throw HttpException::notFound('Checklist template not found');
        $answers = $dto['answers'];
        QaScoring::assertAllAnswered($template['items'], $answers);

        $userId = $req->user['sub'];
        $orm->transaction(function (Orm $tx) use ($answers, $workOrderId, $dto, $userId) {
            foreach ($answers as $a) {
                $create = ['workOrderId' => $workOrderId, 'templateId' => $dto['templateId'], 'itemId' => $a['itemId'], 'result' => $a['result'], 'answeredById' => $userId];
                $update = ['result' => $a['result'], 'answeredById' => $userId, 'answeredAt' => Orm::now()];
                if (array_key_exists('note', $a)) {
                    $create['note'] = $a['note'];
                    $update['note'] = $a['note'];
                }
                $tx->workOrderChecklistAnswer->upsert([
                    'where' => ['workOrderId_itemId' => ['workOrderId' => $workOrderId, 'itemId' => $a['itemId']]],
                    'create' => $create, 'update' => $update,
                ]);
            }
        });

        $critical = [];
        foreach ($template['items'] as $i) if ($i['isCritical']) $critical[$i['id']] = true;
        $failed = [];
        foreach ($answers as $a) if ($a['result'] === 'FAIL' && isset($critical[$a['itemId']])) $failed[$a['itemId']] = true;
        return [
            'workOrderId' => $workOrderId,
            'templateId' => $dto['templateId'],
            'answered' => count($answers),
            'failedCritical' => count(array_filter($answers, fn ($a) => $a['result'] === 'FAIL' && isset($critical[$a['itemId']]))),
            'failedCriticalItems' => array_values(array_map(
                fn ($i) => ['id' => $i['id'], 'promptEn' => $i['promptEn'], 'promptAr' => $i['promptAr']],
                array_filter($template['items'], fn ($i) => isset($failed[$i['id']])),
            )),
        ];
    }

    private static function closeIncident(Request $req): array
    {
        $orm = App::orm();
        $id = $req->param('id');
        $incident = $orm->safetyIncident->findUnique(['where' => ['id' => $id]]);
        if (!$incident) throw HttpException::notFound('Incident not found');
        if ($incident['status'] === 'CLOSED') throw HttpException::badRequest('This incident is already closed');
        return $orm->safetyIncident->update(['where' => ['id' => $id], 'data' => [
            'rootCause' => $req->body['rootCause'], 'correctiveAction' => $req->body['correctiveAction'], 'status' => 'CLOSED', 'closedAt' => Orm::now(),
        ]]);
    }

    public static function register(Router $r): void
    {
        $r->get('/quality/checklist-templates', function (Request $req) {
            $purpose = $req->query['purpose'] ?? null;
            return App::orm()->checklistTemplate->findMany([
                'where' => ['isActive' => true] + (in_array($purpose, self::PURPOSES, true) ? ['purpose' => $purpose] : []),
                'orderBy' => ['code' => 'asc'],
                'include' => self::itemsInclude(),
            ]);
        }, ['perm' => ['quality.read'], 'query' => ['purpose' => 'opt|any']]);

        $r->post('/quality/checklist-templates', function (Request $req) {
            $data = $req->body;
            $items = $data['items'];
            unset($data['items']);
            return App::orm()->checklistTemplate->create(['data' => $data + ['items' => ['create' => $items]], 'include' => self::itemsInclude()]);
        }, ['perm' => ['quality.manageChecklists'], 'body' => self::templateRules(false)]);

        $r->patch('/quality/checklist-templates/:id', fn (Request $req) => self::updateTemplate($req), ['perm' => ['quality.manageChecklists'], 'body' => self::templateRules(true)]);

        $r->get('/quality/work-orders/:id/checklist', fn (Request $req) => App::orm()->workOrderChecklistAnswer->findMany([
            'where' => ['workOrderId' => $req->param('id')],
            'include' => ['item' => true, 'template' => true, 'answeredBy' => ['select' => ['id' => true, 'fullName' => true]]],
            'orderBy' => ['item' => ['order' => 'asc']],
        ]), ['perm' => ['quality.read']]);

        $r->post('/quality/work-orders/:id/checklist', fn (Request $req) => self::submitChecklist($req), ['perm' => ['quality.submitChecklist'], 'body' => [
            'templateId' => 'req|uuid',
            'answers' => ['req|arr', 'of' => ['itemId' => 'req|uuid', 'result' => 'req|enum:ChecklistResult', 'note' => 'opt|string']],
        ]]);

        $r->get('/quality/incidents', function (Request $req) {
            $p = Page::from($req->query);
            $status = $req->query['status'] ?? null;
            $where = $status ? ['status' => $status] : [];
            $orm = App::orm();
            $items = $orm->safetyIncident->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['occurredAt' => 'desc'],
                'include' => [
                    'site' => ['select' => ['id' => true, 'name' => true]],
                    'involves' => ['select' => ['id' => true, 'fullName' => true]],
                    'reportedBy' => ['select' => ['id' => true, 'fullName' => true]],
                ],
            ]);
            return $p->envelope($items, $orm->safetyIncident->count(['where' => $where]));
        }, ['perm' => ['quality.read'], 'query' => Page::RULES + ['status' => 'opt|any']]);

        $r->post('/quality/incidents', function (Request $req) {
            $dto = $req->body;
            $occurredAt = Accounting::parse($dto['occurredAt']) ?? throw HttpException::badRequest('Invalid date');
            unset($dto['occurredAt']);
            $userId = $req->user['sub'];
            return App::reference()->withReference('safetyIncident', fn (string $reference) => App::orm()->safetyIncident->create([
                'data' => $dto + ['reference' => $reference, 'occurredAt' => $occurredAt, 'reportedById' => $userId],
                'include' => [
                    'site' => ['select' => ['id' => true, 'name' => true]],
                    'reportedBy' => ['select' => ['id' => true, 'fullName' => true]],
                ],
            ]));
        }, ['perm' => ['quality.reportIncident'], 'body' => [
            'kind' => 'req|enum:IncidentKind', 'occurredAt' => 'req|date', 'description' => 'req|string|min:10',
            'severity' => 'opt|enum:SeverityLevel', 'location' => 'opt|string', 'siteId' => 'opt|uuid', 'involvesId' => 'opt|uuid',
        ]]);

        $r->patch('/quality/incidents/:id/investigate', function (Request $req) {
            $orm = App::orm();
            $id = $req->param('id');
            if (!$orm->safetyIncident->findUnique(['where' => ['id' => $id]])) throw HttpException::notFound('Incident not found');
            return $orm->safetyIncident->update(['where' => ['id' => $id], 'data' => ['status' => 'UNDER_INVESTIGATION']]);
        }, ['perm' => ['quality.manageIncidents']]);

        $r->post('/quality/incidents/:id/close', fn (Request $req) => self::closeIncident($req), ['perm' => ['quality.manageIncidents'], 'body' => [
            'rootCause' => 'req|string|min:5', 'correctiveAction' => 'req|string|min:5',
        ]]);
    }
}
