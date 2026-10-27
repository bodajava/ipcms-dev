<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Page;

final class ComplaintsModule
{
    private static function findOne(string $id): array
    {
        $c = App::orm()->complaint->findUnique([
            'where' => ['id' => $id],
            'include' => ['customer' => true, 'site' => true, 'assignedTo' => ['select' => ['id' => true, 'fullName' => true]]],
        ]);
        return $c ?? throw HttpException::notFound('Complaint not found');
    }

    public static function register(Router $r): void
    {
        $r->get('/complaints', function (Request $req) {
            $p = Page::from($req->query);
            $where = !empty($req->query['status']) ? ['status' => $req->query['status']] : [];
            $orm = App::orm();
            $items = $orm->complaint->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['createdAt' => 'desc'],
                'include' => [
                    'customer' => ['select' => ['id' => true, 'name' => true]], 'site' => ['select' => ['id' => true, 'name' => true]],
                    'assignedTo' => ['select' => ['id' => true, 'fullName' => true]],
                ],
            ]);
            return $p->envelope($items, $orm->complaint->count(['where' => $where]));
        }, ['perm' => ['complaints.read'], 'query' => Page::RULES + ['status' => 'opt|string']]);

        $r->get('/complaints/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['complaints.read']]);

        $r->post('/complaints', fn (Request $req) => App::reference()->withReference('complaint', fn (string $reference) => App::orm()->complaint->create([
            'data' => $req->body + ['reference' => $reference], 'include' => ['customer' => true, 'site' => true],
        ])), ['perm' => ['complaints.write'], 'body' => [
            'customerId' => 'req|uuid', 'subject' => 'req|string|min:3', 'description' => 'req|string|min:3',
            'siteId' => 'opt|uuid', 'severity' => 'opt|enum:SeverityLevel', 'assignedToId' => 'opt|uuid',
        ]]);

        $r->patch('/complaints/:id/assign/:userId', function (Request $req) {
            self::findOne($req->param('id'));
            return App::orm()->complaint->update(['where' => ['id' => $req->param('id')], 'data' => ['assignedToId' => $req->param('userId'), 'status' => 'INVESTIGATING']]);
        }, ['perm' => ['complaints.write']]);

        // §14 makes root cause and corrective action the price of closing a complaint.
        $r->post('/complaints/:id/resolve', function (Request $req) {
            $c = self::findOne($req->param('id'));
            if ($c['status'] === 'CLOSED') throw HttpException::badRequest('This complaint is already closed');
            return App::orm()->complaint->update(['where' => ['id' => $req->param('id')], 'data' => [
                'rootCause' => $req->body['rootCause'], 'correctiveAction' => $req->body['correctiveAction'], 'status' => 'RESOLVED', 'resolvedAt' => Orm::now(),
            ]]);
        }, ['perm' => ['complaints.resolve'], 'body' => ['rootCause' => 'req|string|min:3', 'correctiveAction' => 'req|string|min:3']]);

        $r->patch('/complaints/:id/close', function (Request $req) {
            $c = self::findOne($req->param('id'));
            if (!$c['rootCause'] || !$c['correctiveAction']) throw HttpException::badRequest('Record the root cause and corrective action before closing this complaint');
            return App::orm()->complaint->update(['where' => ['id' => $req->param('id')], 'data' => ['status' => 'CLOSED']]);
        }, ['perm' => ['complaints.resolve']]);
    }
}
