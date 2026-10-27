<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Page;

final class AssetsModule
{
    private const INCLUDE = [
        'assignedTo' => ['select' => ['id' => true, 'fullName' => true]],
        'branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
    ];

    private static function findOne(string $id): array
    {
        return App::orm()->asset->findUnique(['where' => ['id' => $id], 'include' => self::INCLUDE]) ?? throw HttpException::notFound('Asset not found');
    }

    public static function register(Router $r): void
    {
        $r->get('/assets', function (Request $req) {
            $p = Page::from($req->query);
            $q = $req->query;
            $where = (!empty($q['kind']) ? ['kind' => $q['kind']] : [])
                + (!empty($q['status']) ? ['status' => $q['status']] : [])
                + ($p->q ? ['OR' => [['name' => ['contains' => $p->q]], ['code' => ['contains' => $p->q]], ['plateNumber' => ['contains' => $p->q]]]] : []);
            $orm = App::orm();
            $items = $orm->asset->findMany(['where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['code' => 'asc'], 'include' => self::INCLUDE]);
            return $p->envelope($items, $orm->asset->count(['where' => $where]));
        }, ['perm' => ['assets.read'], 'query' => Page::RULES + ['kind' => 'opt|string', 'status' => 'opt|string']]);

        // §12 asks who holds each asset and when it is next due for service.
        $r->get('/assets/due-for-service', function (Request $req) {
            $days = !empty($req->query['withinDays']) ? (int)$req->query['withinDays'] : 30;
            $cutoff = Orm::now()->modify("+$days days");
            return App::orm()->asset->findMany(['where' => ['nextServiceAt' => ['not' => null, 'lte' => $cutoff]], 'orderBy' => ['nextServiceAt' => 'asc'], 'include' => self::INCLUDE]);
        }, ['perm' => ['assets.read'], 'query' => ['withinDays' => 'opt|string']]);

        $r->get('/assets/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['assets.read']]);

        $r->post('/assets', function (Request $req) {
            $d = $req->body;
            $d['nextServiceAt'] = !empty($d['nextServiceAt']) ? $d['nextServiceAt'] : null;
            return App::orm()->asset->create(['data' => $d]);
        }, ['perm' => ['assets.write'], 'body' => [
            'code' => 'req|string|min:2', 'name' => 'req|string|min:2', 'kind' => 'req|enum:AssetKind', 'serialNumber' => 'opt|string',
            'plateNumber' => 'opt|string', 'nextServiceAt' => 'opt|date', 'notes' => 'opt|string', 'branchId' => 'opt|uuid',
        ]]);

        $r->patch('/assets/:id', function (Request $req) {
            self::findOne($req->param('id'));
            $d = $req->body;
            if (empty($d['nextServiceAt'])) unset($d['nextServiceAt']);
            return App::orm()->asset->update(['where' => ['id' => $req->param('id')], 'data' => $d]);
        }, ['perm' => ['assets.write'], 'body' => [
            'name' => 'opt|string|min:2', 'status' => 'opt|enum:AssetStatus', 'nextServiceAt' => 'opt|date', 'notes' => 'opt|string', 'branchId' => 'opt|uuid',
        ]]);

        // Custody: assigning marks it in use, returning frees it; holder and status move together.
        $r->post('/assets/:id/assign', function (Request $req) {
            self::findOne($req->param('id'));
            $to = $req->body['assignedToId'] ?? null;
            return App::orm()->asset->update([
                'where' => ['id' => $req->param('id')],
                'data' => ['assignedToId' => $to, 'status' => $to ? 'ASSIGNED' : 'AVAILABLE'],
                'include' => ['assignedTo' => ['select' => ['id' => true, 'fullName' => true]]],
            ]);
        }, ['perm' => ['assets.write'], 'body' => ['assignedToId' => 'opt|uuid']]);

        $r->post('/assets/:id/service', function (Request $req) {
            self::findOne($req->param('id'));
            $d = $req->body;
            return App::orm()->asset->update(['where' => ['id' => $req->param('id')], 'data' => [
                'lastServiceAt' => $d['servicedAt'],
                'nextServiceAt' => !empty($d['nextServiceAt']) ? $d['nextServiceAt'] : null,
                // Servicing returns it to the pool unless it was already out.
                'status' => 'AVAILABLE',
            ] + (!empty($d['notes']) ? ['notes' => $d['notes']] : [])]);
        }, ['perm' => ['assets.write'], 'body' => ['servicedAt' => 'req|date', 'nextServiceAt' => 'opt|date', 'notes' => 'opt|string']]);
    }
}
