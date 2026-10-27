<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Support\Page;

final class ProjectsModule
{
    private static function findOne(string $id): array
    {
        $project = App::orm()->project->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'customer' => true, 'site' => true, 'manager' => ['select' => ['id' => true, 'fullName' => true]],
                'contracts' => true, 'visits' => ['orderBy' => ['scheduledAt' => 'desc'], 'take' => 20],
            ],
        ]);
        return $project ?? throw HttpException::notFound('Project not found');
    }

    public static function register(Router $r): void
    {
        $r->get('/projects', function (Request $req) {
            $p = Page::from($req->query);
            $where = (!empty($req->query['status']) ? ['status' => $req->query['status']] : []) + ($p->q ? ['name' => ['contains' => $p->q]] : []);
            $orm = App::orm();
            $items = $orm->project->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['createdAt' => 'desc'],
                'include' => [
                    'customer' => ['select' => ['id' => true, 'name' => true]],
                    'site' => ['select' => ['id' => true, 'name' => true]],
                    'manager' => ['select' => ['id' => true, 'fullName' => true]],
                    '_count' => ['select' => ['contracts' => true, 'visits' => true]],
                ],
            ]);
            return $p->envelope($items, $orm->project->count(['where' => $where]));
        }, ['perm' => ['projects.read'], 'query' => Page::RULES + ['status' => 'opt|string']]);

        $r->get('/projects/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['projects.read']]);

        $r->post('/projects', function (Request $req) {
            $d = $req->body;
            $data = $d;
            unset($data['startDate'], $data['endDate'], $data['budget']);
            $data['startDate'] = $d['startDate'];
            $data['endDate'] = $d['endDate'] ?? null;
            $data['budget'] = $d['budget'] ?? null;
            return App::reference()->withReference('project', fn (string $reference) => App::orm()->project->create([
                'data' => $data + ['reference' => $reference], 'include' => ['customer' => true, 'site' => true],
            ]));
        }, ['perm' => ['projects.write'], 'body' => [
            'name' => 'req|string|min:2', 'customerId' => 'req|uuid', 'startDate' => 'req|date', 'siteId' => 'opt|uuid', 'managerId' => 'opt|uuid',
            'endDate' => 'opt|date', 'budget' => 'opt|num|min:0', 'description' => 'opt|string',
        ]]);

        $r->patch('/projects/:id', function (Request $req) {
            self::findOne($req->param('id'));
            $d = $req->body;
            // A falsy date is left untouched, as in the Node service.
            if (empty($d['startDate'])) unset($d['startDate']);
            if (empty($d['endDate'])) unset($d['endDate']);
            return App::orm()->project->update(['where' => ['id' => $req->param('id')], 'data' => $d]);
        }, ['perm' => ['projects.write'], 'body' => [
            'name' => 'opt|string|min:2', 'status' => 'opt|enum:ProjectStatus', 'managerId' => 'opt|uuid', 'siteId' => 'opt|uuid',
            'startDate' => 'opt|date', 'endDate' => 'opt|date', 'budget' => 'opt|num|min:0', 'description' => 'opt|string',
        ]]);
    }
}
