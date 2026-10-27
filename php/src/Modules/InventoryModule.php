<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Services\StockAlerts;
use Ipcms\Support\Dec;
use Ipcms\Support\Page;

/** Inventory (manual §11): products, warehouses, batches, the stock ledger, custody and live alerts. */
final class InventoryModule
{
    // Movements that take stock out. Everything else adds it back.
    private const OUTBOUND = ['ISSUE', 'TRANSFER_OUT', 'DAMAGED', 'EXPIRED'];

    private static function listProducts(array $q): array
    {
        $p = Page::from($q);
        $where = $p->q !== null ? ['OR' => [['nameEn' => ['contains' => $p->q]], ['nameAr' => ['contains' => $p->q]], ['code' => ['contains' => $p->q]]]] : [];
        $orm = App::orm();
        $items = $orm->product->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['nameEn' => 'asc'],
            'include' => ['batches' => ['select' => ['quantity' => true, 'expiryDate' => true]]],
        ]);
        // Roll the batch balances up so a list row can show total on hand.
        $items = array_map(function ($row) {
            $batches = $row['batches'];
            unset($row['batches']);
            return $row + ['onHand' => Dec::sum(array_column($batches, 'quantity')), 'batchCount' => count($batches)];
        }, $items);
        return $p->envelope($items, $orm->product->count(['where' => $where]));
    }

    private static function productData(array $dto): array
    {
        $data = $dto;
        foreach (['reorderLevel', 'unitCost'] as $k) {
            if (array_key_exists($k, $data)) {
                if ($data[$k] === null) unset($data[$k]);
                else $data[$k] = Dec::norm($data[$k]);
            }
        }
        return $data;
    }

    private static function createProduct(array $dto): array
    {
        $data = self::productData($dto);
        $data['reorderLevel'] = $data['reorderLevel'] ?? '0';
        return App::orm()->product->create(['data' => $data]);
    }

    private static function updateProduct(string $id, array $dto): array
    {
        $orm = App::orm();
        if (!$orm->product->findUnique(['where' => ['id' => $id]])) throw HttpException::notFound('Product not found');
        $updated = $orm->product->update(['where' => ['id' => $id], 'data' => self::productData($dto)]);
        // A new reorder level can raise or clear a low-stock alert.
        StockAlerts::refreshAfterCommit([$id]);
        return $updated;
    }

    /** §11 per-warehouse reorder levels: one row per active warehouse. */
    private static function productLevels(string $productId): array
    {
        $orm = App::orm();
        if (!$orm->product->findUnique(['where' => ['id' => $productId], 'select' => ['id' => true, 'unit' => true, 'reorderLevel' => true]])) {
            throw HttpException::notFound('Product not found');
        }
        $warehouses = $orm->warehouse->findMany(['where' => ['isActive' => true], 'orderBy' => ['name' => 'asc'], 'select' => ['id' => true, 'code' => true, 'name' => true, 'kind' => true]]);
        $levels = $orm->productWarehouseLevel->findMany(['where' => ['productId' => $productId]]);
        $balances = $orm->productBatch->groupBy(['by' => ['warehouseId'], 'where' => ['productId' => $productId], '_sum' => ['quantity' => true]]);
        $out = [];
        foreach ($warehouses as $w) {
            $level = null;
            foreach ($levels as $l) if ($l['warehouseId'] === $w['id']) $level = $l;
            $onHand = '0';
            foreach ($balances as $b) if ($b['warehouseId'] === $w['id']) $onHand = $b['_sum']['quantity'] ?? '0';
            $out[] = ['warehouse' => $w, 'onHand' => $onHand, 'reorderLevel' => $level['reorderLevel'] ?? null, 'targetLevel' => $level['targetLevel'] ?? null];
        }
        return $out;
    }

    /** Replaces a product's per-warehouse levels: a row omitted, or given a reorder level of 0, is removed. */
    private static function setProductLevels(string $productId, array $dto): array
    {
        $orm = App::orm();
        if (!$orm->product->findUnique(['where' => ['id' => $productId], 'select' => ['id' => true]])) throw HttpException::notFound('Product not found');
        $keep = array_values(array_filter($dto['levels'], fn ($l) => $l['reorderLevel'] > 0));
        $ids = array_values(array_unique(array_column($keep, 'warehouseId')));
        if (count($ids) !== count($keep)) throw HttpException::badRequest('Each warehouse can appear only once');
        if ($orm->warehouse->count(['where' => ['id' => ['in' => $ids]]]) !== count($ids)) throw HttpException::notFound('Warehouse not found');
        foreach ($keep as $l) {
            if (isset($l['targetLevel']) && $l['targetLevel'] < $l['reorderLevel']) {
                throw HttpException::badRequest('A target level cannot be below the reorder level');
            }
        }
        $orm->transaction(function (Orm $tx) use ($productId, $ids, $keep) {
            $tx->productWarehouseLevel->deleteMany(['where' => ['productId' => $productId, 'warehouseId' => ['notIn' => $ids]]]);
            foreach ($keep as $l) {
                $data = ['reorderLevel' => Dec::norm($l['reorderLevel']), 'targetLevel' => isset($l['targetLevel']) ? Dec::norm($l['targetLevel']) : null];
                $tx->productWarehouseLevel->upsert([
                    'where' => ['productId_warehouseId' => ['productId' => $productId, 'warehouseId' => $l['warehouseId']]],
                    'create' => ['productId' => $productId, 'warehouseId' => $l['warehouseId']] + $data,
                    'update' => $data,
                ]);
            }
        });
        StockAlerts::refreshAfterCommit([$productId]);
        return self::productLevels($productId);
    }

    private static function listBatches(array $q): array
    {
        $where = ['quantity' => ['gt' => 0]];
        if (!empty($q['productId'])) $where['productId'] = (string)$q['productId'];
        if (!empty($q['warehouseId'])) $where['warehouseId'] = (string)$q['warehouseId'];
        return App::orm()->productBatch->findMany([
            'where' => $where, 'orderBy' => [['expiryDate' => 'asc']],
            'include' => ['product' => true, 'warehouse' => ['select' => ['id' => true, 'name' => true]]],
        ]);
    }

    // Receiving upserts the batch, then writes the ledger entry, together, so the balance never diverges from the ledger.
    private static function receive(array $dto, array $user): array
    {
        $quantity = Dec::norm($dto['quantity']);
        $received = App::orm()->transaction(function (Orm $tx) use ($dto, $user, $quantity) {
            $batch = $tx->productBatch->upsert([
                'where' => ['productId_batchNo_warehouseId' => ['productId' => $dto['productId'], 'batchNo' => $dto['batchNo'], 'warehouseId' => $dto['warehouseId']]],
                'update' => ['quantity' => ['increment' => $quantity]],
                'create' => [
                    'productId' => $dto['productId'], 'warehouseId' => $dto['warehouseId'], 'batchNo' => $dto['batchNo'],
                    'expiryDate' => !empty($dto['expiryDate']) ? $dto['expiryDate'] : null, 'quantity' => $quantity,
                ],
                'include' => ['product' => true],
            ]);
            $tx->stockMovement->create(['data' => [
                'batchId' => $batch['id'], 'warehouseId' => $dto['warehouseId'], 'kind' => 'RECEIPT', 'quantity' => $quantity,
                'reference' => $dto['reference'] ?? null, 'performedById' => $user['sub'],
            ]]);
            return $batch;
        });
        StockAlerts::refreshAfterCommit([$dto['productId']]);
        return $received;
    }

    private static function adjust(array $dto, array $user): ?array
    {
        $orm = App::orm();
        $batch = $orm->productBatch->findUnique(['where' => ['id' => $dto['batchId']], 'include' => ['product' => true]]);
        if (!$batch) throw HttpException::notFound('Batch not found');

        $magnitude = Dec::norm($dto['quantity']);
        $outbound = in_array($dto['kind'], self::OUTBOUND, true);
        if ($outbound && Dec::lt($batch['quantity'], $magnitude)) {
            throw HttpException::badRequest("Only {$batch['quantity']} of {$batch['product']['nameEn']} left in batch {$batch['batchNo']}");
        }
        $signed = $outbound ? Dec::neg($magnitude) : $magnitude;

        $updated = $orm->transaction(function (Orm $tx) use ($dto, $user, $batch, $magnitude, $outbound, $signed) {
            // Conditional on the balance still covering an outbound movement, so two racing issues cannot push a batch negative.
            $changed = $tx->productBatch->updateMany([
                'where' => ['id' => $dto['batchId']] + ($outbound ? ['quantity' => ['gte' => $magnitude]] : []),
                'data' => ['quantity' => ['increment' => $signed]],
            ]);
            if ($changed['count'] === 0) throw HttpException::badRequest("Not enough {$batch['product']['nameEn']} left in batch {$batch['batchNo']}");
            $tx->stockMovement->create(['data' => array_filter([
                'batchId' => $dto['batchId'], 'warehouseId' => $batch['warehouseId'], 'kind' => $dto['kind'], 'quantity' => $signed,
                'notes' => $dto['notes'], 'performedById' => $user['sub'],
                'issuedToId' => $dto['issuedToId'] ?? null, 'issuedToAssetId' => $dto['issuedToAssetId'] ?? null,
            ], fn ($v) => $v !== null)]);
            return $tx->productBatch->findUnique(['where' => ['id' => $dto['batchId']]]);
        });
        StockAlerts::refreshAfterCommit([$batch['productId']]);
        return $updated;
    }

    private static function movements(array $q): array
    {
        $p = Page::from($q);
        return App::orm()->stockMovement->findMany([
            'where' => !empty($q['batchId']) ? ['batchId' => (string)$q['batchId']] : [], 'skip' => $p->skip(), 'take' => $p->pageSize,
            'orderBy' => ['createdAt' => 'desc'],
            'include' => [
                'batch' => ['include' => ['product' => ['select' => ['nameEn' => true, 'nameAr' => true, 'unit' => true]]]],
                'warehouse' => ['select' => ['name' => true]],
                'performedBy' => ['select' => ['fullName' => true]],
            ],
        ]);
    }

    /**
     * What each person is currently holding (§11 العهدة), derived from the ledger: the ledger signs
     * quantities from the warehouse's side (an issue is negative), so custody is the negation of the sum.
     */
    private static function custody(): array
    {
        $movements = App::orm()->stockMovement->findMany([
            'where' => ['issuedToId' => ['not' => null]],
            'include' => ['issuedTo' => ['select' => ['id' => true, 'fullName' => true]], 'batch' => ['include' => ['product' => true]]],
        ]);
        $byHolder = [];
        foreach ($movements as $m) {
            if (!$m['issuedTo']) continue;
            $hid = $m['issuedTo']['id'];
            $byHolder[$hid] ??= ['holderId' => $hid, 'holderName' => $m['issuedTo']['fullName'], 'items' => []];
            $pid = $m['batch']['product']['id'];
            $item = $byHolder[$hid]['items'][$pid] ?? ['nameEn' => $m['batch']['product']['nameEn'], 'unit' => $m['batch']['product']['unit'], 'qty' => '0'];
            $item['qty'] = Dec::sub($item['qty'], $m['quantity']);
            $byHolder[$hid]['items'][$pid] = $item;
        }
        $out = [];
        foreach ($byHolder as $h) {
            // A returned-in-full item nets to zero and is not being held.
            $items = [];
            foreach ($h['items'] as $i) if (!Dec::isZero($i['qty'])) $items[] = ['nameEn' => $i['nameEn'], 'unit' => $i['unit'], 'quantity' => $i['qty']];
            if ($items) $out[] = ['holderId' => $h['holderId'], 'holderName' => $h['holderName'], 'items' => $items];
        }
        return $out;
    }

    /** §11 تحويل بين المخازن: one transaction moves stock between warehouses, with both ledger entries. */
    private static function transfer(array $dto, array $user): array
    {
        $orm = App::orm();
        $source = $orm->productBatch->findUnique(['where' => ['id' => $dto['batchId']], 'include' => ['product' => true]]);
        if (!$source) throw HttpException::notFound('Batch not found');
        if ($source['warehouseId'] === $dto['toWarehouseId']) throw HttpException::badRequest('That batch is already in the destination warehouse');
        if (!$orm->warehouse->findUnique(['where' => ['id' => $dto['toWarehouseId']]])) throw HttpException::notFound('Destination warehouse not found');

        $quantity = Dec::norm($dto['quantity']);
        if (Dec::lt($source['quantity'], $quantity)) {
            throw HttpException::badRequest("Only {$source['quantity']} of {$source['product']['nameEn']} left in batch {$source['batchNo']}");
        }
        $moved = $orm->transaction(function (Orm $tx) use ($dto, $user, $source, $quantity) {
            $taken = $tx->productBatch->updateMany(['where' => ['id' => $source['id'], 'quantity' => ['gte' => $quantity]], 'data' => ['quantity' => ['decrement' => $quantity]]]);
            if ($taken['count'] === 0) throw HttpException::badRequest("Not enough {$source['product']['nameEn']} left in batch {$source['batchNo']}");
            $destination = $tx->productBatch->upsert([
                'where' => ['productId_batchNo_warehouseId' => ['productId' => $source['productId'], 'batchNo' => $source['batchNo'], 'warehouseId' => $dto['toWarehouseId']]],
                'create' => [
                    'productId' => $source['productId'], 'batchNo' => $source['batchNo'], 'expiryDate' => $source['expiryDate'],
                    'unitCost' => $source['unitCost'], 'warehouseId' => $dto['toWarehouseId'], 'quantity' => $quantity,
                ],
                'update' => ['quantity' => ['increment' => $quantity]],
            ]);
            // Both sides recorded, signed from each warehouse's own point of view.
            $tx->stockMovement->createMany(['data' => [
                ['batchId' => $source['id'], 'warehouseId' => $source['warehouseId'], 'kind' => 'TRANSFER_OUT', 'quantity' => Dec::neg($quantity), 'notes' => $dto['notes'], 'performedById' => $user['sub']],
                ['batchId' => $destination['id'], 'warehouseId' => $dto['toWarehouseId'], 'kind' => 'TRANSFER_IN', 'quantity' => $quantity, 'notes' => $dto['notes'], 'performedById' => $user['sub']],
            ]]);
            return $destination;
        });
        StockAlerts::refreshAfterCommit([$source['productId']]);
        return $moved;
    }

    /** §11 alerts, computed live for the dashboard card (the persisted version is the stock alert center). */
    private static function alerts(?string $expiryWindowDays): array
    {
        $orm = App::orm();
        $now = Orm::now();
        $days = ($expiryWindowDays !== null && $expiryWindowDays !== '' && is_numeric($expiryWindowDays)) ? (float)$expiryWindowDays : null;
        if (!$days || $days < 1) {
            $s = $orm->companySettings->findUnique(['where' => ['id' => 'singleton'], 'select' => ['expiryWarningDays' => true]]);
            $days = $s['expiryWarningDays'] ?? StockAlerts::DEFAULT_EXPIRY_WARNING_DAYS;
        }
        $horizon = $now->modify('+' . (int)round(min($days, 3650) * 86400) . ' seconds');
        $windowDays = (float)$days == floor((float)$days) ? (int)$days : (float)$days;

        $batchInclude = ['product' => true, 'warehouse' => ['select' => ['id' => true, 'name' => true]]];
        $expiringRows = $orm->productBatch->findMany([
            'where' => ['quantity' => ['gt' => 0], 'expiryDate' => ['not' => null, 'lte' => $horizon]], 'orderBy' => ['expiryDate' => 'asc'], 'include' => $batchInclude,
        ]);
        $negative = $orm->productBatch->findMany(['where' => ['quantity' => ['lt' => 0]], 'include' => $batchInclude]);
        $products = $orm->product->findMany([
            'where' => ['isActive' => true],
            'select' => [
                'id' => true, 'code' => true, 'nameEn' => true, 'nameAr' => true, 'unit' => true, 'reorderLevel' => true,
                'warehouseLevels' => ['where' => ['warehouse' => ['isActive' => true]], 'include' => ['warehouse' => ['select' => ['id' => true, 'name' => true]]]],
            ],
        ]);
        // Summed in the database, not by loading every batch ever received.
        $balances = $orm->productBatch->groupBy(['by' => ['productId', 'warehouseId'], 'where' => ['warehouse' => ['isActive' => true]], '_sum' => ['quantity' => true]]);

        $total = [];
        $at = [];
        foreach ($balances as $b) {
            $q = $b['_sum']['quantity'] ?? '0';
            $total[$b['productId']] = Dec::add($total[$b['productId']] ?? '0', $q);
            $at["{$b['productId']}:{$b['warehouseId']}"] = $q;
        }

        $lowStock = [];
        $warehouseLowStock = [];
        foreach ($products as $p) {
            $onHand = $total[$p['id']] ?? '0';
            if (Dec::gt($p['reorderLevel'], 0) && Dec::lte($onHand, $p['reorderLevel'])) {
                $lowStock[] = [
                    'id' => $p['id'], 'code' => $p['code'], 'nameEn' => $p['nameEn'], 'nameAr' => $p['nameAr'], 'unit' => $p['unit'],
                    'reorderLevel' => $p['reorderLevel'], 'onHand' => $onHand,
                ];
            }
            foreach ($p['warehouseLevels'] as $l) {
                $bal = $at["{$p['id']}:{$l['warehouseId']}"] ?? '0';
                if (Dec::gt($l['reorderLevel'], 0) && Dec::lte($bal, $l['reorderLevel'])) {
                    $warehouseLowStock[] = [
                        'productId' => $p['id'], 'code' => $p['code'], 'nameEn' => $p['nameEn'], 'nameAr' => $p['nameAr'], 'unit' => $p['unit'],
                        'warehouse' => $l['warehouse'], 'reorderLevel' => $l['reorderLevel'], 'targetLevel' => $l['targetLevel'], 'onHand' => $bal,
                    ];
                }
            }
        }

        $expired = array_values(array_filter($expiringRows, fn ($b) => $b['expiryDate'] && $b['expiryDate'] < $now));
        $expiring = array_values(array_filter($expiringRows, fn ($b) => $b['expiryDate'] && $b['expiryDate'] >= $now));
        return [
            'windowDays' => $windowDays, 'lowStock' => $lowStock, 'warehouseLowStock' => $warehouseLowStock,
            'expiring' => $expiring, 'expired' => $expired, 'negative' => $negative,
        ];
    }

    public static function register(Router $r): void
    {
        $product = [
            'code' => 'req|string|min:2', 'nameEn' => 'req|string', 'nameAr' => 'req|string', 'kind' => 'req|enum:ProductKind', 'unit' => 'req|enum:UnitOfMeasure',
            'activeIngredient' => 'opt|string', 'registrationNo' => 'opt|string', 'packSize' => 'opt|num|min:0.001', 'packDescription' => 'opt|string',
            'supplier' => 'opt|string', 'safetyDataSheetUrl' => 'opt|string', 'reorderLevel' => 'opt|num|min:0', 'unitCost' => 'opt|num|min:0',
        ];
        $warehouse = ['code' => 'req|string', 'name' => 'req|string', 'kind' => 'opt|enum:WarehouseKind', 'branchId' => 'opt|uuid'];
        $optional = fn (array $rules) => array_map(fn ($s) => str_replace('req|', 'opt|', $s), $rules);

        $r->get('/inventory/products', fn (Request $req) => self::listProducts($req->query), ['perm' => ['inventory.read'], 'query' => Page::RULES]);
        $r->post('/inventory/products', fn (Request $req) => self::createProduct($req->body), ['perm' => ['inventory.write'], 'body' => $product]);
        $r->patch('/inventory/products/:id', fn (Request $req) => self::updateProduct($req->param('id'), $req->body), ['perm' => ['inventory.write'], 'body' => $optional($product)]);
        $r->get('/inventory/products/:id/levels', fn (Request $req) => self::productLevels($req->param('id')), ['perm' => ['inventory.read']]);
        $r->put('/inventory/products/:id/levels', fn (Request $req) => self::setProductLevels($req->param('id'), $req->body), [
            'perm' => ['inventory.write'], 'body' => ['levels' => ['req|arr|max:500', 'of' => [
                'warehouseId' => 'req|uuid', 'reorderLevel' => 'req|num|min:0', 'targetLevel' => 'opt|num|min:0',
            ]]],
        ]);

        $r->get('/inventory/warehouses', fn () => App::orm()->warehouse->findMany([
            'orderBy' => ['name' => 'asc'],
            'include' => ['branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]]],
        ]), ['perm' => ['inventory.read']]);
        $r->post('/inventory/warehouses', fn (Request $req) => App::orm()->warehouse->create(['data' => $req->body]), ['perm' => ['inventory.write'], 'body' => $warehouse]);
        $r->patch('/inventory/warehouses/:id', function (Request $req) {
            $orm = App::orm();
            if (!$orm->warehouse->findUnique(['where' => ['id' => $req->param('id')]])) throw HttpException::notFound('Warehouse not found');
            return $orm->warehouse->update(['where' => ['id' => $req->param('id')], 'data' => $req->body]);
        }, ['perm' => ['inventory.write'], 'body' => $optional($warehouse)]);

        $r->get('/inventory/batches', fn (Request $req) => self::listBatches($req->query), ['perm' => ['inventory.read']]);
        $r->post('/inventory/receive', fn (Request $req) => self::receive($req->body, $req->user), [
            'perm' => ['inventory.write'], 'body' => [
                'productId' => 'req|uuid', 'warehouseId' => 'req|uuid', 'batchNo' => 'req|string', 'quantity' => 'req|num|min:0.001',
                'expiryDate' => 'opt|date', 'reference' => 'opt|string',
            ],
        ]);
        $r->post('/inventory/adjust', fn (Request $req) => self::adjust($req->body, $req->user), [
            'perm' => ['inventory.write'], 'body' => [
                'batchId' => 'req|uuid', 'kind' => 'req|enum:StockMovementKind', 'quantity' => 'req|num|min:0.001', 'notes' => 'req|string|min:3',
                'issuedToId' => 'opt|uuid', 'issuedToAssetId' => 'opt|uuid',
            ],
        ]);
        $r->get('/inventory/movements', fn (Request $req) => self::movements($req->query), ['perm' => ['inventory.read'], 'query' => Page::RULES + ['batchId' => 'opt|string']]);
        $r->post('/inventory/transfer', fn (Request $req) => self::transfer($req->body, $req->user), [
            'perm' => ['inventory.write'], 'body' => ['batchId' => 'req|uuid', 'toWarehouseId' => 'req|uuid', 'quantity' => 'req|num|min:0.001', 'notes' => 'req|string|min:3'],
        ]);
        $r->get('/inventory/custody', fn () => self::custody(), ['perm' => ['inventory.read']]);
        $r->get('/inventory/alerts', fn (Request $req) => self::alerts(isset($req->query['expiryWindowDays']) ? (string)$req->query['expiryWindowDays'] : null), ['perm' => ['inventory.read']]);
    }
}
