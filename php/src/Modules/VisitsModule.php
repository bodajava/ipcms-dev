<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Clock;
use Ipcms\Support\Page;

final class VisitsModule
{
    private static function findOne(string $id): array
    {
        $visit = App::orm()->visit->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'site' => ['include' => ['customer' => true, 'areas' => true]],
                'contract' => true, 'serviceType' => true,
                'technician' => ['select' => ['id' => true, 'fullName' => true]],
                'team' => ['include' => ['members' => ['include' => ['user' => ['select' => ['id' => true, 'fullName' => true]]]]]],
                'workOrder' => ['include' => ['materials' => ['include' => ['batch' => ['include' => ['product' => true]]]]]],
            ],
        ]);
        return $visit ?? throw HttpException::notFound('Visit not found');
    }

    /** §9: the technician's phone view, today's work for this person only. */
    public static function myDay(array $user, ?string $dateIso): array
    {
        $day = $dateIso ? Clock::parse($dateIso) : Orm::now();
        $start = Clock::startOfDay($day);
        $end = Clock::startOfDay(Clock::addDays($start, 1)->modify('+12 hours')); // next local midnight, DST-safe
        return App::orm()->visit->findMany([
            'where' => ['technicianId' => $user['sub'], 'scheduledAt' => ['gte' => $start, 'lt' => $end], 'status' => ['in' => ['SCHEDULED', 'IN_PROGRESS']]],
            'orderBy' => ['scheduledAt' => 'asc'],
            'include' => [
                'site' => ['include' => [
                    'customer' => ['select' => ['id' => true, 'name' => true]], 'areas' => true,
                    '_count' => ['select' => ['devices' => ['where' => ['isActive' => true]]]],
                ]],
                'serviceType' => true,
                'workOrder' => ['include' => ['_count' => ['select' => ['deviceReadings' => true]]]],
                'contract' => ['select' => ['id' => true, 'reference' => true, 'scope' => true]],
            ],
        ]);
    }

    public static function register(Router $r): void
    {
        $dur = 'opt|int|min:15|max:720';

        $r->get('/visits', function (Request $req) {
            $p = Page::from($req->query);
            $q = $req->query;
            $range = [];
            if (!empty($q['from'])) $range['gte'] = $q['from'];
            if (!empty($q['to'])) $range['lte'] = $q['to'];
            $where = (!empty($q['status']) ? ['status' => $q['status']] : []) + (!empty($q['technicianId']) ? ['technicianId' => $q['technicianId']] : []) + ($range ? ['scheduledAt' => $range] : []);
            $orm = App::orm();
            $items = $orm->visit->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['scheduledAt' => 'asc'],
                'include' => [
                    'site' => ['include' => ['customer' => ['select' => ['id' => true, 'name' => true]]]],
                    'serviceType' => ['select' => ['id' => true, 'nameEn' => true, 'nameAr' => true]],
                    'technician' => ['select' => ['id' => true, 'fullName' => true]],
                    'team' => ['select' => ['id' => true, 'name' => true]],
                    'workOrder' => ['select' => ['id' => true, 'reference' => true, 'status' => true]],
                ],
            ]);
            return $p->envelope($items, $orm->visit->count(['where' => $where]));
        }, ['perm' => ['visits.list'], 'query' => Page::RULES + ['status' => 'opt|string', 'technicianId' => 'opt|string', 'from' => 'opt|string', 'to' => 'opt|string']]);

        // Any signed-in user can read their own day: scoped to the caller by the token.
        $r->get('/visits/my-day', fn (Request $req) => self::myDay($req->user, $req->query['date'] ?? null), ['query' => ['date' => 'opt|string']]);

        $r->get('/visits/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['visits.view']]);

        $r->post('/visits', fn (Request $req) => App::reference()->withReference('visit', fn (string $reference) => App::orm()->visit->create([
            'data' => $req->body + ['reference' => $reference], 'include' => ['site' => ['include' => ['customer' => true]]],
        ])), ['perm' => ['visits.schedule'], 'body' => [
            'siteId' => 'req|uuid', 'scheduledAt' => 'req|date', 'kind' => 'opt|enum:VisitKind', 'contractId' => 'opt|uuid', 'serviceTypeId' => 'opt|uuid',
            'teamId' => 'opt|uuid', 'technicianId' => 'opt|uuid', 'priority' => 'opt|enum:VisitPriority', 'notes' => 'opt|string', 'durationMinutes' => $dur,
        ]]);

        $r->patch('/visits/:id/assign', function (Request $req) {
            $id = $req->param('id');
            $visit = self::findOne($id);
            $dto = $req->body;
            if ($visit['status'] === 'COMPLETED') throw HttpException::badRequest('A completed visit cannot be reassigned');
            // Only a real change of time is refused; a supervisor may still hand a started job to someone else.
            $moves = isset($dto['scheduledAt']) && Clock::parse($dto['scheduledAt']) != $visit['scheduledAt'];
            if ($moves && ($visit['status'] !== 'SCHEDULED' || $visit['workOrder'])) throw HttpException::badRequest('A visit that has started cannot be moved');
            return App::orm()->visit->update(['where' => ['id' => $id], 'data' => $dto, 'include' => ['technician' => ['select' => ['id' => true, 'fullName' => true]]]]);
        }, ['perm' => ['visits.schedule'], 'body' => ['teamId' => 'opt|uuid', 'technicianId' => 'opt|uuid', 'scheduledAt' => 'opt|date', 'durationMinutes' => $dur]]);

        $r->patch('/visits/:id/status/:status', function (Request $req) {
            self::findOne($req->param('id'));
            if (!in_array($req->param('status'), (require dirname(__DIR__) . '/Generated/schema.php')['enums']['VisitStatus'], true)) throw HttpException::badRequest('Invalid visit status');
            return App::orm()->visit->update(['where' => ['id' => $req->param('id')], 'data' => ['status' => $req->param('status')]]);
        }, ['perm' => ['visits.schedule']]);
    }
}
