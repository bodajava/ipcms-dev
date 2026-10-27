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

/** Procurement: suppliers, purchase orders (draft -> approval -> receipt) and purchase requisitions. */
final class ProcurementModule
{
    private static function orderInclude(): array
    {
        return [
            'supplier' => true,
            'warehouse' => ['include' => ['branch' => true]],
            'branch' => true,
            'requisition' => ['select' => ['id' => true, 'reference' => true]],
            'createdBy' => ['select' => ['id' => true, 'fullName' => true]],
            'approvedBy' => ['select' => ['id' => true, 'fullName' => true]],
            'lines' => ['include' => ['product' => true], 'orderBy' => ['id' => 'asc']],
            'receipts' => [
                'include' => ['receivedBy' => ['select' => ['id' => true, 'fullName' => true]], 'lines' => ['include' => ['batch' => true]]],
                'orderBy' => ['receivedAt' => 'desc'],
            ],
        ];
    }

    private static function requisitionInclude(): array
    {
        return [
            'branch' => true,
            'warehouse' => true,
            'requestedBy' => ['select' => ['id' => true, 'fullName' => true]],
            'approvedBy' => ['select' => ['id' => true, 'fullName' => true]],
            'lines' => ['include' => ['product' => true], 'orderBy' => ['id' => 'asc']],
            'purchaseOrders' => ['select' => ['id' => true, 'reference' => true, 'status' => true]],
        ];
    }

    // --- suppliers ----------------------------------------------------------

    private static function createSupplier(array $dto): array
    {
        return App::orm()->supplier->create(['data' => array_merge($dto, ['code' => strtoupper(trim($dto['code']))])]);
    }

    private static function updateSupplier(string $id, array $dto): array
    {
        $orm = App::orm();
        if (!$orm->supplier->findUnique(['where' => ['id' => $id]])) throw HttpException::notFound('Supplier not found');
        if (!empty($dto['code'])) $dto['code'] = strtoupper(trim($dto['code']));
        return $orm->supplier->update(['where' => ['id' => $id], 'data' => $dto]);
    }

    // --- purchase orders ----------------------------------------------------

    private static function listOrders(array $q): array
    {
        $p = Page::from($q);
        $where = [];
        if (!empty($q['status'])) $where['status'] = $q['status'];
        if (!empty($q['branchId'])) $where['branchId'] = $q['branchId'];
        if ($p->q !== null) $where['OR'] = [['reference' => ['contains' => $p->q]], ['supplier' => ['name' => ['contains' => $p->q]]]];
        $orm = App::orm();
        $items = $orm->purchaseOrder->findMany(['where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['createdAt' => 'desc'], 'include' => self::orderInclude()]);
        return $p->envelope($items, $orm->purchaseOrder->count(['where' => $where]));
    }

    private static function findOrder(string $id): array
    {
        $order = App::orm()->purchaseOrder->findUnique(['where' => ['id' => $id], 'include' => self::orderInclude()]);
        return $order ?? throw HttpException::notFound('Purchase order not found');
    }

    /** @param list<array<string,mixed>> $lines */
    private static function totals(array $lines, null|string|int|float $taxRate): array
    {
        $subtotal = '0';
        foreach ($lines as $l) $subtotal = Dec::add($subtotal, Dec::mul($l['quantity'], $l['unitCost']));
        $tax = Dec::div(Dec::mul($subtotal, $taxRate ?? 0), 100);
        return ['subtotal' => $subtotal, 'taxRate' => Dec::norm($taxRate ?? 0), 'taxTotal' => $tax, 'total' => Dec::add($subtotal, $tax)];
    }

    private static function orderLines(array $lines): array
    {
        return array_map(fn ($l) => array_filter([
            'productId' => $l['productId'], 'description' => $l['description'] ?? null,
            'quantity' => Dec::norm($l['quantity']), 'unitCost' => Dec::norm($l['unitCost']),
            'lineTotal' => Dec::mul($l['quantity'], $l['unitCost']),
        ], fn ($v) => $v !== null), $lines);
    }

    private static function assertMasterData(array $dto): void
    {
        $orm = App::orm();
        $supplier = $orm->supplier->findUnique(['where' => ['id' => $dto['supplierId']]]);
        $warehouse = $orm->warehouse->findUnique(['where' => ['id' => $dto['warehouseId']]]);
        $ids = array_values(array_unique(array_column($dto['lines'], 'productId')));
        $productCount = $orm->product->count(['where' => ['id' => ['in' => $ids], 'isActive' => true]]);
        if (!$supplier || !$supplier['isActive']) throw HttpException::badRequest('Supplier is not active');
        if (!$warehouse || !$warehouse['isActive']) throw HttpException::badRequest('Warehouse is not active');
        if (!empty($dto['branchId']) && $warehouse['branchId'] && $warehouse['branchId'] !== $dto['branchId']) {
            throw HttpException::badRequest('Warehouse belongs to a different branch');
        }
        if ($productCount !== count($ids)) throw HttpException::badRequest('One or more products are unavailable');
    }

    private static function createOrder(array $dto, array $actor): array
    {
        self::assertMasterData($dto);
        $totals = self::totals($dto['lines'], $dto['taxRate'] ?? 0);
        return App::reference()->withReference('purchaseOrder', fn (string $reference) => App::orm()->purchaseOrder->create([
            'data' => array_filter([
                'reference' => $reference, 'supplierId' => $dto['supplierId'], 'warehouseId' => $dto['warehouseId'], 'branchId' => $dto['branchId'] ?? null,
                'expectedAt' => !empty($dto['expectedAt']) ? $dto['expectedAt'] : null, 'notes' => $dto['notes'] ?? null, 'createdById' => $actor['sub'],
            ], fn ($v) => $v !== null) + $totals + ['lines' => ['create' => self::orderLines($dto['lines'])]],
            'include' => self::orderInclude(),
        ]));
    }

    private static function updateOrder(string $id, array $dto): array
    {
        $current = self::findOrder($id);
        if (!in_array($current['status'], ['DRAFT', 'REJECTED'], true)) throw HttpException::badRequest('Only draft or rejected orders can be revised');
        $merged = [
            'supplierId' => $dto['supplierId'] ?? $current['supplierId'],
            'warehouseId' => $dto['warehouseId'] ?? $current['warehouseId'],
            'branchId' => $dto['branchId'] ?? $current['branchId'],
            'expectedAt' => $dto['expectedAt'] ?? $current['expectedAt'],
            'notes' => $dto['notes'] ?? $current['notes'],
            'taxRate' => $dto['taxRate'] ?? $current['taxRate'],
            'lines' => $dto['lines'] ?? array_map(fn ($l) => [
                'productId' => $l['productId'], 'description' => $l['description'], 'quantity' => $l['quantity'], 'unitCost' => $l['unitCost'],
            ], $current['lines']),
        ];
        self::assertMasterData($merged);
        $totals = self::totals($merged['lines'], $merged['taxRate'] ?? 0);
        return App::orm()->transaction(function (Orm $tx) use ($id, $merged, $totals) {
            $tx->purchaseOrderLine->deleteMany(['where' => ['purchaseOrderId' => $id]]);
            return $tx->purchaseOrder->update([
                'where' => ['id' => $id],
                'data' => array_filter([
                    'supplierId' => $merged['supplierId'], 'warehouseId' => $merged['warehouseId'], 'branchId' => $merged['branchId'],
                    'notes' => $merged['notes'],
                ], fn ($v) => $v !== null) + [
                    'expectedAt' => $merged['expectedAt'] ?: null,
                    'status' => 'DRAFT', 'rejectedAt' => null, 'rejectedReason' => null,
                ] + $totals + ['lines' => ['create' => self::orderLines($merged['lines'])]],
                'include' => self::orderInclude(),
            ]);
        });
    }

    private static function submit(string $id): array
    {
        $order = self::findOrder($id);
        if ($order['status'] !== 'DRAFT') throw HttpException::badRequest('Only a draft order can be submitted');
        return App::orm()->purchaseOrder->update(['where' => ['id' => $id], 'data' => ['status' => 'PENDING_APPROVAL', 'submittedAt' => Orm::now()]]);
    }

    private static function approve(string $id, array $actor): array
    {
        $order = self::findOrder($id);
        if ($order['status'] !== 'PENDING_APPROVAL') throw HttpException::badRequest('Only a pending order can be approved');
        return App::orm()->purchaseOrder->update(['where' => ['id' => $id], 'data' => ['status' => 'APPROVED', 'approvedAt' => Orm::now(), 'approvedById' => $actor['sub']]]);
    }

    private static function reject(string $id, array $dto, array $actor): array
    {
        $order = self::findOrder($id);
        if ($order['status'] !== 'PENDING_APPROVAL') throw HttpException::badRequest('Only a pending order can be rejected');
        return App::orm()->purchaseOrder->update(['where' => ['id' => $id], 'data' => [
            'status' => 'REJECTED', 'rejectedAt' => Orm::now(), 'rejectedReason' => $dto['reason'], 'approvedById' => $actor['sub'],
        ]]);
    }

    private static function receive(string $id, array $dto, array $actor): array
    {
        $order = self::findOrder($id);
        if (!in_array($order['status'], ['APPROVED', 'PARTIALLY_RECEIVED'], true)) throw HttpException::badRequest('The order must be approved before receipt');
        $ids = array_column($dto['lines'], 'purchaseOrderLineId');
        if (count(array_unique($ids)) !== count($ids)) throw HttpException::badRequest('Each order line can appear only once per receipt');
        $byId = [];
        foreach ($order['lines'] as $l) $byId[$l['id']] = $l;
        foreach ($dto['lines'] as $line) {
            $ordered = $byId[$line['purchaseOrderLineId']] ?? null;
            if (!$ordered) throw HttpException::badRequest('Receipt line is not part of this order');
            if (Dec::gt($line['quantity'], Dec::sub($ordered['quantity'], $ordered['receivedQuantity']))) {
                throw HttpException::badRequest('Receipt quantity exceeds the outstanding quantity');
            }
        }

        $received = App::reference()->withReference('purchaseReceipt', fn (string $reference) => App::orm()->transaction(function (Orm $tx) use ($id, $dto, $actor, $order, $byId, $reference) {
            $receipt = $tx->purchaseReceipt->create(['data' => array_filter([
                'reference' => $reference, 'purchaseOrderId' => $id, 'receivedById' => $actor['sub'], 'notes' => $dto['notes'] ?? null,
            ], fn ($v) => $v !== null)]);

            foreach ($dto['lines'] as $input) {
                $ordered = $byId[$input['purchaseOrderLineId']];
                $quantity = Dec::norm($input['quantity']);
                $batchNo = trim($input['batchNo']);
                $batch = $tx->productBatch->upsert([
                    'where' => ['productId_batchNo_warehouseId' => ['productId' => $ordered['productId'], 'batchNo' => $batchNo, 'warehouseId' => $order['warehouseId']]],
                    'create' => [
                        'productId' => $ordered['productId'], 'warehouseId' => $order['warehouseId'], 'batchNo' => $batchNo,
                        'expiryDate' => !empty($input['expiryDate']) ? $input['expiryDate'] : null, 'quantity' => $quantity, 'unitCost' => $ordered['unitCost'],
                    ],
                    'update' => ['quantity' => ['increment' => $quantity], 'unitCost' => $ordered['unitCost']] + (!empty($input['expiryDate']) ? ['expiryDate' => $input['expiryDate']] : []),
                ]);
                $tx->purchaseReceiptLine->create(['data' => ['receiptId' => $receipt['id'], 'purchaseOrderLineId' => $ordered['id'], 'batchId' => $batch['id'], 'quantity' => $quantity]]);
                $tx->purchaseOrderLine->update(['where' => ['id' => $ordered['id']], 'data' => ['receivedQuantity' => ['increment' => $quantity]]]);
                $tx->stockMovement->create(['data' => [
                    'batchId' => $batch['id'], 'warehouseId' => $order['warehouseId'], 'kind' => 'RECEIPT', 'quantity' => $quantity,
                    'reference' => $reference, 'notes' => "Purchase order {$order['reference']}", 'performedById' => $actor['sub'],
                ]]);
                $tx->product->update(['where' => ['id' => $ordered['productId']], 'data' => ['unitCost' => $ordered['unitCost']]]);
            }

            $completed = true;
            foreach ($tx->purchaseOrderLine->findMany(['where' => ['purchaseOrderId' => $id], 'select' => ['quantity' => true, 'receivedQuantity' => true]]) as $l) {
                if (Dec::lt($l['receivedQuantity'], $l['quantity'])) $completed = false;
            }
            $tx->purchaseOrder->update(['where' => ['id' => $id], 'data' => ['status' => $completed ? 'RECEIVED' : 'PARTIALLY_RECEIVED']]);
            return $tx->purchaseReceipt->findUnique(['where' => ['id' => $receipt['id']], 'include' => ['lines' => ['include' => ['batch' => ['include' => ['product' => true]]]]]]);
        }));
        // Received stock can clear low-stock alerts.
        StockAlerts::refreshAfterCommit(array_column($order['lines'], 'productId'));
        return $received;
    }

    /** Cancels an order nothing has been received against; once goods are in, the order is history. */
    private static function cancelOrder(string $id, array $dto): array
    {
        $order = self::findOrder($id);
        if ($order['receipts']) throw HttpException::badRequest('Goods were received against this order; it cannot be cancelled');
        $open = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'];
        if (!in_array($order['status'], $open, true)) throw HttpException::badRequest('This order can no longer be cancelled');
        $r = App::orm()->purchaseOrder->updateMany([
            'where' => ['id' => $id, 'status' => ['in' => $open]],
            'data' => ['status' => 'CANCELLED', 'cancelledAt' => Orm::now(), 'rejectedReason' => $dto['reason']],
        ]);
        if ($r['count'] === 0) throw HttpException::conflict('The order just changed');
        return self::findOrder($id);
    }

    // --- requisitions -------------------------------------------------------

    private static function listRequisitions(array $q, array $user): array
    {
        $p = Page::from($q);
        $perms = App::permissions();
        // Requesters without approval or purchasing rights see their own only.
        $seeAll = $perms->has($user, 'procurement.approveRequisition') || $perms->has($user, 'procurement.write');
        $schema = require dirname(__DIR__) . '/Generated/schema.php';
        $where = [];
        if (!empty($q['status']) && in_array($q['status'], $schema['enums']['PurchaseRequisitionStatus'], true)) $where['status'] = $q['status'];
        if (!$seeAll || (($q['mine'] ?? null) === 'true')) $where['requestedById'] = $user['sub'];
        if ($p->q !== null) $where['OR'] = [['reference' => ['contains' => $p->q]], ['justification' => ['contains' => $p->q]]];
        $orm = App::orm();
        $items = $orm->purchaseRequisition->findMany(['where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['createdAt' => 'desc'], 'include' => self::requisitionInclude()]);
        return $p->envelope($items, $orm->purchaseRequisition->count(['where' => $where]));
    }

    private static function findRequisition(string $id): array
    {
        $r = App::orm()->purchaseRequisition->findUnique(['where' => ['id' => $id], 'include' => self::requisitionInclude()]);
        return $r ?? throw HttpException::notFound('Requisition not found');
    }

    private static function requisitionLines(array $lines): array
    {
        return array_map(fn ($l) => array_filter([
            'productId' => $l['productId'], 'quantity' => Dec::norm($l['quantity']),
            'estimatedUnitCost' => isset($l['estimatedUnitCost']) ? Dec::norm($l['estimatedUnitCost']) : null, 'notes' => $l['notes'] ?? null,
        ], fn ($v) => $v !== null), $lines);
    }

    private static function assertRequisitionData(?string $warehouseId, ?string $branchId, array $lines): void
    {
        $orm = App::orm();
        if ($warehouseId) {
            $warehouse = $orm->warehouse->findUnique(['where' => ['id' => $warehouseId]]);
            if (!$warehouse || !$warehouse['isActive']) throw HttpException::badRequest('Warehouse is not active');
            if ($branchId && $warehouse['branchId'] && $warehouse['branchId'] !== $branchId) throw HttpException::badRequest('Warehouse belongs to a different branch');
        }
        $ids = array_values(array_unique(array_column($lines, 'productId')));
        if ($ids && $orm->product->count(['where' => ['id' => ['in' => $ids], 'isActive' => true]]) !== count($ids)) {
            throw HttpException::badRequest('One or more products are unavailable');
        }
    }

    private static function createRequisition(array $dto, array $actor): array
    {
        self::assertRequisitionData($dto['warehouseId'] ?? null, $dto['branchId'] ?? null, $dto['lines']);
        return App::reference()->withReference('purchaseRequisition', fn (string $reference) => App::orm()->purchaseRequisition->create([
            'data' => array_filter([
                'reference' => $reference, 'branchId' => $dto['branchId'] ?? null, 'warehouseId' => $dto['warehouseId'] ?? null,
                'neededBy' => !empty($dto['neededBy']) ? $dto['neededBy'] : null, 'justification' => $dto['justification'], 'requestedById' => $actor['sub'],
            ], fn ($v) => $v !== null) + ['lines' => ['create' => self::requisitionLines($dto['lines'])]],
            'include' => self::requisitionInclude(),
        ]));
    }

    private static function assertRequester(array $requisition, array $actor): void
    {
        if ($requisition['requestedById'] !== $actor['sub'] && $actor['role'] !== 'SENIOR_MANAGEMENT') {
            throw HttpException::forbidden('Only the requester can change this');
        }
    }

    // Nobody approves their own request, unless they run the company.
    private static function assertNotOwnRequisition(array $requisition, array $actor): void
    {
        if ($requisition['requestedById'] === $actor['sub'] && $actor['role'] !== 'SENIOR_MANAGEMENT') {
            throw HttpException::forbidden('You cannot decide your own requisition');
        }
    }

    private static function updateRequisition(string $id, array $dto, array $actor): array
    {
        $current = self::findRequisition($id);
        self::assertRequester($current, $actor);
        if (!in_array($current['status'], ['DRAFT', 'REJECTED'], true)) throw HttpException::badRequest('Only a draft or rejected requisition can be revised');
        self::assertRequisitionData($dto['warehouseId'] ?? $current['warehouseId'], $dto['branchId'] ?? $current['branchId'], $dto['lines'] ?? []);
        return App::orm()->transaction(function (Orm $tx) use ($id, $dto) {
            if (isset($dto['lines'])) $tx->purchaseRequisitionLine->deleteMany(['where' => ['requisitionId' => $id]]);
            $data = [];
            foreach (['branchId', 'warehouseId', 'justification'] as $k) if (array_key_exists($k, $dto)) $data[$k] = $dto[$k];
            if (!empty($dto['neededBy'])) $data['neededBy'] = $dto['neededBy'];
            $data += ['status' => 'DRAFT', 'rejectedAt' => null, 'rejectedReason' => null];
            if (isset($dto['lines'])) $data['lines'] = ['create' => self::requisitionLines($dto['lines'])];
            return $tx->purchaseRequisition->update(['where' => ['id' => $id], 'data' => $data, 'include' => self::requisitionInclude()]);
        });
    }

    private static function transitionRequisition(string $id, array $from, array $data, string $message): array
    {
        $r = App::orm()->purchaseRequisition->updateMany(['where' => ['id' => $id, 'status' => ['in' => $from]], 'data' => $data]);
        if ($r['count'] === 0) throw HttpException::badRequest($message);
        return self::findRequisition($id);
    }

    private static function cancelRequisition(string $id, array $actor): array
    {
        $requisition = self::findRequisition($id);
        if (!App::permissions()->has($actor, 'procurement.approveRequisition')) self::assertRequester($requisition, $actor);
        return self::transitionRequisition($id, ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'], ['status' => 'CANCELLED'], 'This requisition can no longer be cancelled');
    }

    /** Turns an approved requisition into a draft purchase order, in one transaction, so it is never ordered twice. */
    private static function convertRequisition(string $id, array $dto, array $actor): array
    {
        $requisition = self::findRequisition($id);
        if ($requisition['status'] !== 'APPROVED') throw HttpException::badRequest('Only an approved requisition can be ordered');
        $warehouseId = $dto['warehouseId'] ?? $requisition['warehouseId'];
        if (!$warehouseId) throw HttpException::badRequest('Choose the warehouse to deliver to');
        $byId = [];
        foreach ($requisition['lines'] as $l) $byId[$l['id']] = $l;
        $lines = [];
        foreach ($dto['lines'] as $input) {
            $line = $byId[$input['requisitionLineId']] ?? null;
            if (!$line) throw HttpException::badRequest('Line is not part of this requisition');
            $quantity = $input['quantity'] ?? $line['quantity'];
            if (Dec::gt($quantity, $line['quantity'])) throw HttpException::badRequest('An order cannot be for more than was requested');
            $lines[] = ['productId' => $line['productId'], 'description' => $line['notes'], 'quantity' => $quantity, 'unitCost' => $input['unitCost']];
        }
        $orderDto = [
            'supplierId' => $dto['supplierId'], 'warehouseId' => $warehouseId, 'branchId' => $requisition['branchId'],
            'taxRate' => $dto['taxRate'] ?? null, 'notes' => "Requisition {$requisition['reference']}", 'lines' => $lines,
        ];
        self::assertMasterData($orderDto);
        $totals = self::totals($lines, $dto['taxRate'] ?? 0);

        return App::reference()->withReference('purchaseOrder', fn (string $reference) => App::orm()->transaction(function (Orm $tx) use ($id, $dto, $actor, $orderDto, $lines, $totals, $reference) {
            $r = $tx->purchaseRequisition->updateMany(['where' => ['id' => $id, 'status' => 'APPROVED'], 'data' => ['status' => 'ORDERED']]);
            if ($r['count'] === 0) throw HttpException::conflict('This requisition was already ordered');
            return $tx->purchaseOrder->create([
                'data' => array_filter([
                    'reference' => $reference, 'requisitionId' => $id, 'supplierId' => $orderDto['supplierId'], 'warehouseId' => $orderDto['warehouseId'],
                    'branchId' => $orderDto['branchId'], 'expectedAt' => !empty($dto['expectedAt']) ? $dto['expectedAt'] : null,
                    'notes' => $orderDto['notes'], 'createdById' => $actor['sub'],
                ], fn ($v) => $v !== null) + $totals + ['lines' => ['create' => self::orderLines($lines)]],
                'include' => self::orderInclude(),
            ]);
        }));
    }

    public static function register(Router $r): void
    {
        $supplier = [
            'code' => 'req|string|min:2', 'name' => 'req|string|min:2', 'taxNumber' => 'opt|string', 'contactName' => 'opt|string', 'phone' => 'opt|string',
            'email' => 'opt|email', 'address' => 'opt|string', 'notes' => 'opt|string', 'paymentTermsDays' => 'opt|num|min:0|max:365',
        ];
        $line = ['productId' => 'req|uuid', 'description' => 'opt|string', 'quantity' => 'req|num|min:0.001', 'unitCost' => 'req|num|min:0'];
        $order = [
            'supplierId' => 'req|uuid', 'warehouseId' => 'req|uuid', 'branchId' => 'opt|uuid', 'expectedAt' => 'opt|date', 'notes' => 'opt|string',
            'taxRate' => 'opt|num|min:0|max:100', 'lines' => ['req|arr|min:1', 'of' => $line],
        ];
        $orderPatch = ['supplierId' => 'opt|uuid', 'warehouseId' => 'opt|uuid'] + $order;
        $orderPatch['lines'] = ['opt|arr|min:1', 'of' => $line];
        $reason = ['reason' => 'req|string|min:3'];
        $reqLine = ['productId' => 'req|uuid', 'quantity' => 'req|num|min:0.001', 'estimatedUnitCost' => 'opt|num|min:0', 'notes' => 'opt|string|max:191'];
        $requisition = [
            'branchId' => 'opt|uuid', 'warehouseId' => 'opt|uuid', 'neededBy' => 'opt|date', 'justification' => 'req|string|min:3|max:2000',
            'lines' => ['req|arr|min:1', 'of' => $reqLine],
        ];
        $requisitionPatch = array_merge($requisition, ['justification' => 'opt|string|min:3|max:2000', 'lines' => ['opt|arr|min:1', 'of' => $reqLine]]);

        $r->get('/procurement/suppliers', fn () => App::orm()->supplier->findMany([
            'orderBy' => [['isActive' => 'desc'], ['name' => 'asc']], 'include' => ['_count' => ['select' => ['purchaseOrders' => true]]],
        ]), ['perm' => ['procurement.read']]);
        $r->post('/procurement/suppliers', fn (Request $req) => self::createSupplier($req->body), ['perm' => ['procurement.write'], 'body' => $supplier]);
        $r->patch('/procurement/suppliers/:id', fn (Request $req) => self::updateSupplier($req->param('id'), $req->body), [
            'perm' => ['procurement.write'], 'body' => array_map(fn ($s) => str_replace('req|', 'opt|', $s), $supplier) + ['isActive' => 'opt|bool'],
        ]);

        $r->get('/procurement/orders', fn (Request $req) => self::listOrders($req->query), [
            'perm' => ['procurement.read'], 'query' => Page::RULES + ['status' => 'opt|string', 'branchId' => 'opt|string'],
        ]);
        $r->get('/procurement/orders/:id', fn (Request $req) => self::findOrder($req->param('id')), ['perm' => ['procurement.read']]);
        $r->post('/procurement/orders', fn (Request $req) => self::createOrder($req->body, $req->user), ['perm' => ['procurement.write'], 'body' => $order]);
        $r->patch('/procurement/orders/:id', fn (Request $req) => self::updateOrder($req->param('id'), $req->body), ['perm' => ['procurement.write'], 'body' => $orderPatch]);
        $r->post('/procurement/orders/:id/submit', fn (Request $req) => self::submit($req->param('id')), ['perm' => ['procurement.write']]);
        $r->post('/procurement/orders/:id/approve', fn (Request $req) => self::approve($req->param('id'), $req->user), ['perm' => ['procurement.approve']]);
        $r->post('/procurement/orders/:id/reject', fn (Request $req) => self::reject($req->param('id'), $req->body, $req->user), ['perm' => ['procurement.approve'], 'body' => $reason]);
        $r->post('/procurement/orders/:id/cancel', fn (Request $req) => self::cancelOrder($req->param('id'), $req->body), ['perm' => ['procurement.write'], 'body' => $reason]);

        $r->get('/procurement/requisitions', fn (Request $req) => self::listRequisitions($req->query, $req->user), [
            'perm' => ['procurement.request'], 'query' => Page::RULES + ['status' => 'opt|string', 'mine' => 'opt|string'],
        ]);
        $r->get('/procurement/requisitions/:id', fn (Request $req) => self::findRequisition($req->param('id')), ['perm' => ['procurement.request']]);
        $r->post('/procurement/requisitions', fn (Request $req) => self::createRequisition($req->body, $req->user), ['perm' => ['procurement.request'], 'body' => $requisition]);
        $r->patch('/procurement/requisitions/:id', fn (Request $req) => self::updateRequisition($req->param('id'), $req->body, $req->user), ['perm' => ['procurement.request'], 'body' => $requisitionPatch]);
        $r->post('/procurement/requisitions/:id/submit', function (Request $req) {
            $requisition = self::findRequisition($req->param('id'));
            self::assertRequester($requisition, $req->user);
            return self::transitionRequisition($req->param('id'), ['DRAFT'], ['status' => 'PENDING_APPROVAL', 'submittedAt' => Orm::now()], 'Only a draft requisition can be submitted');
        }, ['perm' => ['procurement.request']]);
        $r->post('/procurement/requisitions/:id/approve', function (Request $req) {
            $requisition = self::findRequisition($req->param('id'));
            self::assertNotOwnRequisition($requisition, $req->user);
            return self::transitionRequisition($req->param('id'), ['PENDING_APPROVAL'], [
                'status' => 'APPROVED', 'approvedAt' => Orm::now(), 'approvedById' => $req->user['sub'],
            ], 'Only a pending requisition can be approved');
        }, ['perm' => ['procurement.approveRequisition']]);
        $r->post('/procurement/requisitions/:id/reject', function (Request $req) {
            $requisition = self::findRequisition($req->param('id'));
            self::assertNotOwnRequisition($requisition, $req->user);
            return self::transitionRequisition($req->param('id'), ['PENDING_APPROVAL'], [
                'status' => 'REJECTED', 'rejectedAt' => Orm::now(), 'rejectedReason' => $req->body['reason'], 'approvedById' => $req->user['sub'],
            ], 'Only a pending requisition can be rejected');
        }, ['perm' => ['procurement.approveRequisition'], 'body' => $reason]);
        $r->post('/procurement/requisitions/:id/cancel', fn (Request $req) => self::cancelRequisition($req->param('id'), $req->user), ['perm' => ['procurement.request']]);
        $r->post('/procurement/requisitions/:id/convert', fn (Request $req) => self::convertRequisition($req->param('id'), $req->body, $req->user), [
            'perm' => ['procurement.write'], 'body' => [
                'supplierId' => 'req|uuid', 'warehouseId' => 'opt|uuid', 'expectedAt' => 'opt|date', 'taxRate' => 'opt|num|min:0|max:100',
                'lines' => ['req|arr|min:1', 'of' => ['requisitionLineId' => 'req|uuid', 'unitCost' => 'req|num|min:0', 'quantity' => 'opt|num|min:0.001']],
            ],
        ]);

        $r->post('/procurement/orders/:id/receipts', fn (Request $req) => self::receive($req->param('id'), $req->body, $req->user), [
            'perm' => ['procurement.write'], 'body' => [
                'lines' => ['req|arr|min:1', 'of' => ['purchaseOrderLineId' => 'req|uuid', 'quantity' => 'req|num|min:0.001', 'batchNo' => 'req|string|min:1', 'expiryDate' => 'opt|date']],
                'notes' => 'opt|string',
            ],
        ]);
    }
}
