<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;

final class TeamsModule
{
    private const MEMBER_USER = ['select' => ['id' => true, 'fullName' => true, 'email' => true, 'role' => ['select' => ['name' => true]]]];

    private static function findOne(string $id): array
    {
        $team = App::orm()->team->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'branch' => true,
                'members' => ['include' => ['user' => self::MEMBER_USER]],
                'visits' => ['orderBy' => ['scheduledAt' => 'desc'], 'take' => 20],
            ],
        ]);
        return $team ?? throw HttpException::notFound('Team not found');
    }

    public static function register(Router $r): void
    {
        $r->get('/teams', fn () => App::orm()->team->findMany([
            'orderBy' => ['name' => 'asc'],
            'include' => [
                'branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                'members' => ['include' => ['user' => self::MEMBER_USER]],
                '_count' => ['select' => ['visits' => true]],
            ],
        ]), ['perm' => ['teams.read']]);

        $r->get('/teams/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['teams.read']]);

        $r->post('/teams', fn (Request $req) => App::orm()->team->create(['data' => $req->body]), [
            'perm' => ['teams.write'], 'body' => ['name' => 'req|string|min:2', 'branchId' => 'opt|uuid'],
        ]);

        $r->patch('/teams/:id', function (Request $req) {
            self::findOne($req->param('id'));
            return App::orm()->team->update(['where' => ['id' => $req->param('id')], 'data' => $req->body]);
        }, ['perm' => ['teams.write'], 'body' => ['name' => 'opt|string|min:2', 'isActive' => 'opt|bool', 'branchId' => 'opt|uuid']]);

        $r->post('/teams/:id/members', function (Request $req) {
            $teamId = $req->param('id');
            $userId = $req->body['userId'];
            $team = self::findOne($teamId);
            $orm = App::orm();
            $user = $orm->user->findUnique(['where' => ['id' => $userId], 'include' => ['role' => true]]);
            if (!$user) throw HttpException::notFound('User not found');
            // A team is field staff; finance or sales would land in the technician lists.
            if (!in_array($user['role']['name'], ['TECHNICIAN', 'SUPERVISOR', 'OPERATIONS_MANAGER'], true)) {
                throw HttpException::badRequest("{$user['role']['name']} is not a field role and cannot join a team");
            }
            if ($team['branchId'] && $user['branchId'] !== $team['branchId']) {
                throw HttpException::badRequest('Assign the person to the same branch before adding them to this team');
            }
            if ($orm->teamMember->findUnique(['where' => ['teamId_userId' => ['teamId' => $teamId, 'userId' => $userId]]])) {
                throw HttpException::badRequest('Already a member of this team');
            }
            return $orm->teamMember->create(['data' => ['teamId' => $teamId, 'userId' => $userId], 'include' => ['user' => ['select' => ['id' => true, 'fullName' => true]]]]);
        }, ['perm' => ['teams.write'], 'body' => ['userId' => 'req|uuid']]);

        $r->delete('/teams/:id/members/:userId', function (Request $req) {
            $orm = App::orm();
            $member = $orm->teamMember->findUnique(['where' => ['teamId_userId' => ['teamId' => $req->param('id'), 'userId' => $req->param('userId')]]]);
            if (!$member) throw HttpException::notFound('Not a member of this team');
            $orm->teamMember->delete(['where' => ['id' => $member['id']]]);
            return ['success' => true];
        }, ['perm' => ['teams.write']]);
    }
}
