<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Services\Signatures;
use Ipcms\Services\StockAlerts;
use Ipcms\Support\Dec;
use Ipcms\Support\Page;

/** Work orders (§9, §15): started from a visit, completed with materials and signature, then reviewed. */
final class WorkOrdersModule
{
    private static function findOne(string $id): array
    {
        $wo = App::orm()->workOrder->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'visit' => ['include' => [
                    'site' => ['include' => ['customer' => true]],
                    'serviceType' => true,
                    'technician' => ['select' => ['id' => true, 'fullName' => true]],
                ]],
                'materials' => ['include' => ['batch' => ['include' => ['product' => true]]]],
                'observations' => ['include' => ['pestType' => true]],
                'reviewedBy' => ['select' => ['id' => true, 'fullName' => true]],
                'deviceReadings' => [
                    'include' => [
                        'device' => ['select' => ['id' => true, 'code' => true, 'type' => true, 'placement' => true, 'area' => ['select' => ['name' => true]]]],
                        'pestType' => true,
                    ],
                    'orderBy' => ['device' => ['code' => 'asc']],
                ],
            ],
        ]);
        if (!$wo) throw HttpException::notFound('Work order not found');
        // photoUrls holds storage keys; on S3 they only become viewable once signed, per response.
        $keys = is_array($wo['photoUrls']) ? array_values($wo['photoUrls']) : [];
        $wo['photoUrls'] = App::storage()->resolveUrls($keys);
        return $wo;
    }

    private static function findAll(array $q): array
    {
        $p = Page::from($q);
        $where = !empty($q['status']) ? ['status' => $q['status']] : [];
        $orm = App::orm();
        $items = $orm->workOrder->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['createdAt' => 'desc'],
            'include' => [
                'visit' => ['include' => [
                    'site' => ['include' => ['customer' => ['select' => ['id' => true, 'name' => true]]]],
                    'technician' => ['select' => ['id' => true, 'fullName' => true]],
                ]],
                '_count' => ['select' => ['materials' => true]],
            ],
        ]);
        return $p->envelope($items, $orm->workOrder->count(['where' => $where]));
    }

    // Starting a visit creates its work order (one per visit) and flips the visit to IN_PROGRESS.
    private static function start(string $visitId, array $user): array
    {
        $orm = App::orm();
        $visit = $orm->visit->findUnique(['where' => ['id' => $visitId], 'include' => ['workOrder' => true]]);
        if (!$visit) throw HttpException::notFound('Visit not found');
        if ($visit['workOrder']) return self::findOne($visit['workOrder']['id']);

        if ($visit['technicianId'] !== $user['sub'] && !App::permissions()->has($user, 'workOrders.actForOthers')) {
            throw HttpException::forbidden('This visit is assigned to another technician');
        }
        return App::reference()->withReference('workOrder', fn (string $reference) => $orm->transaction(function (Orm $tx) use ($visitId, $reference) {
            $tx->visit->update(['where' => ['id' => $visitId], 'data' => ['status' => 'IN_PROGRESS']]);
            return $tx->workOrder->create(['data' => ['reference' => $reference, 'visitId' => $visitId, 'status' => 'IN_PROGRESS', 'startedAt' => Orm::now()]]);
        }));
    }

    // Completing records what was applied and draws the material out of stock in the same transaction.
    private static function complete(string $id, array $dto, array $user, array $evidence): array
    {
        $wo = self::findOne($id);
        if (in_array($wo['status'], ['CLOSED', 'APPROVED'], true)) throw HttpException::badRequest('This work order is already closed');
        if ($wo['visit']['technicianId'] && $wo['visit']['technicianId'] !== $user['sub']) {
            if (!App::permissions()->has($user, 'workOrders.actForOthers')) throw HttpException::forbidden('This work order belongs to another technician');
        }
        $signature = $dto['customerSignature'] ?? null;
        if ($signature) {
            $name = $dto['customerSignerName'] ?? null;
            if (!is_string($name) || mb_strlen($name) < 2 || mb_strlen($name) > 120) {
                $len = is_string($name) && mb_strlen($name) > 120 ? 'shorter than or equal to 120' : 'longer than or equal to 2';
                throw HttpException::badRequest(["customerSignerName must be $len characters"] + (is_string($name) ? [] : [1 => 'customerSignerName must be a string']));
            }
        }

        $orm = App::orm();
        $materials = $dto['materials'];
        // Validate stock before writing anything, so a shortfall fails cleanly rather than half-applying.
        $batchRows = $materials ? $orm->productBatch->findMany(['where' => ['id' => ['in' => array_column($materials, 'batchId')]], 'include' => ['product' => true]]) : [];
        $batches = [];
        foreach ($batchRows as $b) $batches[$b['id']] = $b;
        // Completing again first puts back what the previous completion drew, so stock is never consumed twice.
        $restored = [];
        foreach ($wo['materials'] as $m) $restored[$m['batchId']] = Dec::add($restored[$m['batchId']] ?? '0', $m['quantity']);
        $requested = [];
        foreach ($materials as $material) {
            $batch = $batches[$material['batchId']] ?? null;
            if (!$batch) throw HttpException::notFound("Batch {$material['batchId']} not found");
            $total = Dec::add($requested[$material['batchId']] ?? '0', $material['quantity']);
            $requested[$material['batchId']] = $total;
            $available = Dec::add($batch['quantity'], $restored[$material['batchId']] ?? 0);
            if (Dec::lt($available, $total)) {
                throw HttpException::badRequest("Not enough {$batch['product']['nameEn']} in batch {$batch['batchNo']}: $available available, $total requested");
            }
        }

        // The signature image goes to storage before the transaction (storage is not transactional).
        $signatures = App::signatures();
        $image = $signature ? $signatures->storeImage($signature) : null;
        try {
            $completed = self::completeInTx($id, $wo, $dto, $batches, $user, $evidence, $image, $signatures);
            StockAlerts::refreshAfterCommit(array_merge(
                array_map(fn ($b) => $b['productId'], array_values($batches)),
                array_map(fn ($m) => $m['batch']['productId'], $wo['materials']),
            ));
            return $completed;
        } catch (\Throwable $e) {
            if ($image) App::storage()->remove($image['key']);
            throw $e;
        }
    }

    private static function completeInTx(string $id, array $wo, array $dto, array $batches, array $user, array $evidence, ?array $image, Signatures $signatures): array
    {
        return App::orm()->transaction(function (Orm $tx) use ($id, $wo, $dto, $batches, $user, $evidence, $image, $signatures) {
            foreach ($wo['materials'] as $previous) {
                $tx->productBatch->update(['where' => ['id' => $previous['batchId']], 'data' => ['quantity' => ['increment' => $previous['quantity']]]]);
                $tx->stockMovement->create(['data' => [
                    'batchId' => $previous['batchId'], 'warehouseId' => $previous['batch']['warehouseId'], 'kind' => 'RETURN', 'quantity' => $previous['quantity'],
                    'reference' => $wo['reference'], 'notes' => 'Re-completed: the previous consumption is put back', 'performedById' => $user['sub'],
                ]]);
            }
            $tx->workOrderMaterial->deleteMany(['where' => ['workOrderId' => $id]]);
            $tx->visitObservation->deleteMany(['where' => ['workOrderId' => $id]]);

            if (!empty($dto['observations'])) {
                $tx->visitObservation->createMany(['data' => array_map(fn ($o) => $o + ['workOrderId' => $id], $dto['observations'])]);
            }

            foreach ($dto['materials'] as $material) {
                $batch = $batches[$material['batchId']];
                $quantity = Dec::norm($material['quantity']);
                $tx->workOrderMaterial->create(['data' => array_filter([
                    'workOrderId' => $id, 'batchId' => $material['batchId'], 'quantity' => $quantity, 'dosageNote' => $material['dosageNote'] ?? null,
                ], fn ($v) => $v !== null)]);
                // Conditional, so a concurrent issue cannot push the batch negative.
                $taken = $tx->productBatch->updateMany(['where' => ['id' => $material['batchId'], 'quantity' => ['gte' => $quantity]], 'data' => ['quantity' => ['decrement' => $quantity]]]);
                if ($taken['count'] === 0) throw HttpException::badRequest("Not enough {$batch['product']['nameEn']} left in batch {$batch['batchNo']}");
                $tx->stockMovement->create(['data' => [
                    'batchId' => $material['batchId'], 'warehouseId' => $batch['warehouseId'], 'kind' => 'ISSUE', 'quantity' => Dec::neg($quantity),
                    'reference' => $wo['reference'], 'performedById' => $user['sub'],
                ]]);
            }

            $tx->visit->update(['where' => ['id' => $wo['visitId']], 'data' => ['status' => 'COMPLETED']]);

            if ($image) {
                // Completing again replaces the customer's signature: the old one is voided, not deleted.
                $signatures->recordInTx($tx, [
                    'subject' => 'WORK_ORDER', 'subjectId' => $id, 'party' => 'CUSTOMER', 'image' => $image,
                    'signerName' => $dto['customerSignerName'] ?? '', 'signerTitle' => $dto['customerSignerTitle'] ?? null,
                    'method' => $dto['signatureMethod'] ?? null, 'replace' => true,
                ], $user, $evidence);
            }

            $data = [];
            foreach (['treatmentNotes', 'postServiceAdvice'] as $k) if (array_key_exists($k, $dto)) $data[$k] = $dto[$k];
            return $tx->workOrder->update([
                'where' => ['id' => $id],
                'data' => $data + ['photoUrls' => $dto['photoUrls'] ?? [], 'completedAt' => Orm::now(), 'status' => 'AWAITING_REVIEW'],
                'include' => ['materials' => ['include' => ['batch' => ['include' => ['product' => true]]]]],
            ]);
        });
    }

    // §15: a supervisor or quality officer signs the job off before it can be reported on or invoiced.
    private static function review(string $id, array $dto, array $user): array
    {
        $wo = self::findOne($id);
        if ($wo['status'] !== 'AWAITING_REVIEW') {
            throw HttpException::badRequest("Only a work order awaiting review can be reviewed (this one is {$wo['status']})");
        }
        $orm = App::orm();
        // A failed critical checklist item is what stops a job being signed off.
        $failedCritical = $orm->workOrderChecklistAnswer->findMany([
            'where' => ['workOrderId' => $id, 'result' => 'FAIL', 'item' => ['is' => ['isCritical' => true]]],
            'include' => ['item' => ['select' => ['promptEn' => true, 'promptAr' => true]]],
        ]);
        if ($dto['approved'] && $failedCritical) {
            throw HttpException::badRequest(count($failedCritical) . ' critical checklist item(s) failed — reject the job or re-record the checklist');
        }
        $data = ['status' => $dto['approved'] ? 'APPROVED' : 'REJECTED', 'reviewedById' => $user['sub'], 'reviewedAt' => Orm::now()];
        if (array_key_exists('reviewNotes', $dto)) $data['reviewNotes'] = $dto['reviewNotes'];
        $updated = $orm->workOrder->update(['where' => ['id' => $id], 'data' => $data]);
        if (!$dto['approved'] && !empty($dto['raiseNcr']) && $failedCritical) {
            $lines = array_map(fn ($a) => "{$a['item']['promptEn']} / {$a['item']['promptAr']}" . (!empty($a['note']) ? " — {$a['note']}" : ''), $failedCritical);
            if (!empty($dto['reviewNotes'])) $lines[] = $dto['reviewNotes'];
            App::reference()->withReference('nonConformance', fn (string $reference) => $orm->nonConformance->create(['data' => [
                'reference' => $reference, 'source' => 'WORK_ORDER_REVIEW', 'severity' => 'HIGH',
                'title' => mb_substr("{$wo['reference']}: {$failedCritical[0]['item']['promptEn']}", 0, 191),
                'description' => implode("\n", $lines), 'workOrderId' => $id, 'siteId' => $wo['visit']['siteId'], 'raisedById' => $user['sub'],
            ]]));
        }
        return $updated;
    }

    public static function register(Router $r): void
    {
        $r->get('/work-orders', fn (Request $req) => self::findAll($req->query), ['perm' => ['workOrders.list'], 'query' => Page::RULES + ['status' => 'opt|string']]);
        $r->get('/work-orders/:id', function (Request $req) {
            $wo = self::findOne($req->param('id'));
            return $wo + ['signatures' => App::signatures()->forSubject('WORK_ORDER', $req->param('id'))];
        }, ['perm' => ['workOrders.view']]);
        $r->post('/work-orders/start/:visitId', fn (Request $req) => self::start($req->param('visitId'), $req->user), ['perm' => ['workOrders.execute']]);
        $r->post('/work-orders/:id/complete', function (Request $req) {
            $sig = $req->body['customerSignature'] ?? null;
            if ($sig !== null && !preg_match('#^data:image/png;base64,[A-Za-z0-9+/=]+$#', $sig)) {
                throw HttpException::badRequest(['customerSignature must match /^data:image\/png;base64,[A-Za-z0-9+/=]+$/ regular expression']);
            }
            return self::complete($req->param('id'), $req->body, $req->user, ['ip' => $req->ip, 'userAgent' => $req->userAgent()]);
        }, ['perm' => ['workOrders.execute'], 'body' => [
            'observations' => ['opt|arr', 'of' => ['pestTypeId' => 'req|uuid', 'severity' => 'req|enum:SeverityLevel', 'locationNote' => 'opt|string', 'notes' => 'opt|string']],
            'treatmentNotes' => 'opt|string', 'postServiceAdvice' => 'opt|string',
            'customerSignature' => 'opt|string|max:' . Signatures::MAX_DATA_URL, 'customerSignerName' => 'opt|string',
            'customerSignerTitle' => 'opt|string|max:120', 'signatureMethod' => 'opt|enum:SignatureMethod', 'photoUrls' => 'opt|arr',
            'materials' => ['req|arr', 'of' => ['batchId' => 'req|uuid', 'quantity' => 'req|num|min:0.001', 'dosageNote' => 'opt|string']],
        ]]);
        $r->post('/work-orders/:id/review', fn (Request $req) => self::review($req->param('id'), $req->body, $req->user), [
            'perm' => ['workOrders.review'], 'body' => ['approved' => 'req|bool', 'reviewNotes' => 'opt|string', 'raiseNcr' => 'opt|bool'],
        ]);
    }
}
