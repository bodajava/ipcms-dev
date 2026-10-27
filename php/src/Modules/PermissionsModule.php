<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;

/** The roles & permissions screen's API. */
final class PermissionsModule
{
    private static function role(Request $req): string
    {
        $role = $req->param('role');
        if (!in_array($role, App::permissions()->roleNames(), true)) {
            throw HttpException::badRequest('Validation failed (enum string is expected)');
        }
        return $role;
    }

    public static function register(Router $r): void
    {
        $perm = ['perm' => ['permissions.manage']];

        $r->get('/permissions/catalogue', fn () => App::permissions()->catalogue(), $perm);
        $r->get('/permissions/roles', fn () => App::permissions()->listRoles(), $perm);
        $r->put('/permissions/roles/:role', fn (Request $req) => App::permissions()->setRolePermissions($req->user, self::role($req), $req->body['permissions']), $perm + [
            'status' => 200,
            'body' => ['permissions' => ['req|arr|max:500', 'of' => 'string']],
        ]);
        $r->post('/permissions/roles/:role/reset', fn (Request $req) => App::permissions()->resetRole($req->user, self::role($req)), $perm + ['status' => 200]);
        $r->get('/permissions/users/:userId', fn (Request $req) => App::permissions()->getUserPermissions($req->param('userId')), $perm);
        $r->put('/permissions/users/:userId/overrides', fn (Request $req) => App::permissions()->setUserOverrides($req->user, $req->param('userId'), $req->body['overrides']), $perm + [
            'status' => 200,
            'body' => ['overrides' => ['req|arr|max:500', 'of' => [
                'permission' => 'req|string|max:64',
                'effect' => 'req|enum:PermissionEffect',
                'reason' => 'opt|string|max:191',
                'expiresAt' => 'opt|date',
            ]]],
        ]);
    }
}
