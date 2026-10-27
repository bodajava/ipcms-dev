<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;

final class BranchesModule
{
    private const BODY = [
        'code' => 'req|string|min:2', 'nameAr' => 'req|string|min:2', 'nameEn' => 'req|string|min:2',
        'city' => 'opt|string', 'address' => 'opt|string', 'phone' => 'opt|string', 'email' => 'opt|email',
    ];

    private static function findOne(string $id): array
    {
        $branch = App::orm()->branch->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'users' => ['where' => ['isActive' => true], 'select' => ['id' => true, 'fullName' => true, 'email' => true], 'orderBy' => ['fullName' => 'asc']],
                'teams' => ['select' => ['id' => true, 'name' => true, 'isActive' => true]],
                'warehouses' => ['select' => ['id' => true, 'code' => true, 'name' => true, 'isActive' => true]],
                'assets' => ['select' => ['id' => true, 'code' => true, 'name' => true, 'status' => true]],
                'sites' => ['select' => ['id' => true, 'name' => true, 'city' => true, 'isActive' => true]],
            ],
        ]);
        return $branch ?? throw HttpException::notFound('Branch not found');
    }

    public static function register(Router $r): void
    {
        $r->get('/branches', fn () => App::orm()->branch->findMany([
            'orderBy' => [['isActive' => 'desc'], ['code' => 'asc']],
            'include' => ['_count' => ['select' => ['users' => true, 'teams' => true, 'warehouses' => true, 'assets' => true, 'sites' => true, 'purchaseOrders' => true]]],
        ]), ['perm' => ['branches.read']]);

        $r->get('/branches/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['branches.read']]);

        $r->post('/branches', function (Request $req) {
            $d = $req->body;
            $d['code'] = strtoupper(trim($d['code']));
            return App::orm()->branch->create(['data' => $d]);
        }, ['perm' => ['branches.write'], 'body' => self::BODY]);

        $r->patch('/branches/:id', function (Request $req) {
            self::findOne($req->param('id'));
            $d = $req->body;
            if (!empty($d['code'])) $d['code'] = strtoupper(trim($d['code']));
            return App::orm()->branch->update(['where' => ['id' => $req->param('id')], 'data' => $d]);
        }, ['perm' => ['branches.write'], 'body' => array_map(fn ($s) => str_replace('req|', 'opt|', $s), self::BODY) + ['isActive' => 'opt|bool']]);
    }
}
