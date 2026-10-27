<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Accounting;
use Ipcms\Support\Clock;

/**
 * The integrated calendar: projections of visits, inspections, renewals, leave
 * and credential expiries, plus the calendar's own events. Port of
 * backend/src/calendar/calendar.module.ts.
 */
final class CalendarModule
{
    private const SOURCES = ['VISIT', 'INSPECTION', 'CONTRACT_RENEWAL', 'LEAVE', 'CREDENTIAL_EXPIRY', 'EVENT'];
    private const MAX_SPAN_DAYS = 62;
    private const SOURCE_CAP = 500;
    private const UUID_RE = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private static function iso(\DateTimeInterface $d): string
    {
        return Accounting::isoInstant($d);
    }

    private static function addMinutes(\DateTimeInterface $d, int $m): \DateTimeImmutable
    {
        return \DateTimeImmutable::createFromInterface($d)->modify(($m >= 0 ? '+' : '') . $m . ' minutes');
    }

    private static function orNull(mixed $v): mixed
    {
        return ($v === null || $v === '' || $v === false || $v === 0) ? null : $v;
    }

    /** The earlier of the window's start and midnight UTC of its first day. */
    private static function fromDay(\DateTimeImmutable $from): \DateTimeImmutable
    {
        $day = Accounting::date($from);
        return $day < $from ? $day : $from;
    }

    private static function caller(array $user): array
    {
        $row = App::orm()->user->findUnique([
            'where' => ['id' => $user['sub']],
            'select' => ['branchId' => true, 'teamMemberships' => ['select' => ['teamId' => true]]],
        ]);
        return [
            'user' => $user,
            'perms' => App::permissions()->forUser($user),
            'branchId' => $row['branchId'] ?? null,
            'teamIds' => array_map(fn ($m) => $m['teamId'], $row['teamMemberships'] ?? []),
        ];
    }

    /** @return array<string,string> source => 'all'|'own' */
    private static function access(array $perms): array
    {
        $has = fn (string $k) => isset($perms[$k]);
        $scope = [];
        if ($has('visits.list')) $scope['VISIT'] = 'all';
        elseif ($has('workOrders.execute')) $scope['VISIT'] = 'own';
        if ($has('inspections.write') || ($has('inspections.read') && $has('visits.list'))) $scope['INSPECTION'] = 'all';
        elseif ($has('inspections.read')) $scope['INSPECTION'] = 'own';
        if ($has('contracts.read')) $scope['CONTRACT_RENEWAL'] = 'all';
        $scope['LEAVE'] = ($has('staff.read') || $has('hr.view')) ? 'all' : 'own';
        $scope['CREDENTIAL_EXPIRY'] = $has('staff.read') ? 'all' : 'own';
        if ($has('calendar.view')) $scope['EVENT'] = $has('calendar.manageEvents') ? 'all' : 'own';
        return $scope;
    }

    private static function mayEdit(array $event, array $c): bool
    {
        return $event['createdById'] === $c['user']['sub'] || isset($c['perms']['calendar.manageEvents']);
    }

    private static function eventVisibility(array $c): array
    {
        $or = [['createdById' => $c['user']['sub']], ['assigneeId' => $c['user']['sub']]];
        if ($c['teamIds']) $or[] = ['teamId' => ['in' => $c['teamIds']]];
        $branchOr = [['branchId' => null]];
        if ($c['branchId']) $branchOr[] = ['branchId' => $c['branchId']];
        $or[] = ['assigneeId' => null, 'teamId' => null, 'OR' => $branchOr];
        return ['OR' => $or];
    }

    // --- feed -------------------------------------------------------------

    private static function feed(array $q, array $user): array
    {
        $from = Clock::parse($q['from']);
        $to = Clock::parse($q['to']);
        if (!($to > $from)) throw HttpException::badRequest('"to" must be after "from"');
        if (($to->getTimestamp() - $from->getTimestamp()) * 1000 + ((int)$to->format('v') - (int)$from->format('v')) > self::MAX_SPAN_DAYS * 86400000) {
            throw HttpException::badRequest('The calendar shows at most ' . self::MAX_SPAN_DAYS . ' days at a time');
        }
        $c = self::caller($user);
        $access = self::access($c['perms']);
        $allowed = array_values(array_filter(self::SOURCES, fn ($s) => isset($access[$s])));
        $requested = $q['sources'] ?? [];
        $wanted = $requested ? array_values(array_filter($allowed, fn ($s) => in_array($s, $requested, true))) : $allowed;
        $w = [
            'from' => $from, 'to' => $to, 'branchId' => $q['branchId'] ?? null, 'teamId' => $q['teamId'] ?? null,
            'technicianId' => $q['technicianId'] ?? null, 'includeCancelled' => $q['includeCancelled'] ?? false,
        ];
        $items = [];
        $truncated = false;
        foreach ($wanted as $s) {
            $r = match ($s) {
                'VISIT' => self::visits($w, $c, $access['VISIT']),
                'INSPECTION' => self::inspections($w, $c, $access['INSPECTION']),
                'CONTRACT_RENEWAL' => self::renewals($w),
                'LEAVE' => self::leave($w, $c, $access['LEAVE']),
                'CREDENTIAL_EXPIRY' => self::credentials($w, $c, $access['CREDENTIAL_EXPIRY']),
                'EVENT' => self::events($w, $c, $access['EVENT']),
            };
            array_push($items, ...$r['items']);
            $truncated = $truncated || $r['truncated'];
        }
        usort($items, fn ($a, $b) => strcmp($a['start'], $b['start']));
        return ['from' => self::iso($from), 'to' => self::iso($to), 'sources' => $allowed, 'items' => $items, 'truncated' => $truncated];
    }

    private static function personFilter(array $w): bool
    {
        return (bool)($w['teamId'] || $w['technicianId']);
    }

    private static function visits(array $w, array $c, string $scope): array
    {
        $and = [['scheduledAt' => ['gte' => $w['from'], 'lt' => $w['to']]]];
        if (!$w['includeCancelled']) $and[] = ['status' => ['not' => 'CANCELLED']];
        if ($w['branchId']) $and[] = ['OR' => [['site' => ['branchId' => $w['branchId']]], ['team' => ['branchId' => $w['branchId']]]]];
        if ($w['teamId']) $and[] = ['teamId' => $w['teamId']];
        if ($w['technicianId']) $and[] = ['technicianId' => $w['technicianId']];
        if ($scope === 'own') {
            $and[] = ['OR' => [['technicianId' => $c['user']['sub']], ['team' => ['members' => ['some' => ['userId' => $c['user']['sub']]]]]]];
        }
        $rows = App::orm()->visit->findMany([
            'where' => ['AND' => $and], 'orderBy' => ['scheduledAt' => 'asc'], 'take' => self::SOURCE_CAP,
            'include' => [
                'site' => ['include' => ['customer' => ['select' => ['id' => true, 'name' => true]]]],
                'serviceType' => ['select' => ['id' => true, 'nameEn' => true, 'nameAr' => true]],
                'technician' => ['select' => ['id' => true, 'fullName' => true]],
                'team' => ['select' => ['id' => true, 'name' => true]],
                'workOrder' => ['select' => ['id' => true, 'reference' => true, 'status' => true, 'startedAt' => true, 'completedAt' => true]],
            ],
        ]);
        $mayMove = isset($c['perms']['visits.schedule']);
        $items = [];
        foreach ($rows as $v) {
            $wo = $v['workOrder'] ?? null;
            $start = ($wo['startedAt'] ?? null) ?? $v['scheduledAt'];
            $end = ($wo['completedAt'] ?? null) ?? self::addMinutes($start, $v['durationMinutes']);
            $items[] = [
                'id' => ($wo ? 'WORK_ORDER' : 'VISIT') . ':' . $v['id'],
                'type' => $wo ? 'WORK_ORDER' : 'VISIT',
                'entityId' => $v['id'],
                'title' => $v['site']['customer']['name'] . ' — ' . $v['site']['name'],
                'reference' => $wo['reference'] ?? $v['reference'],
                'start' => self::iso($start),
                'end' => self::iso($end > $start ? $end : self::addMinutes($start, 15)),
                'allDay' => false,
                'status' => $wo['status'] ?? $v['status'],
                'priority' => $v['priority'],
                'technician' => $v['technician'],
                'team' => $v['team'],
                'site' => ['id' => $v['site']['id'], 'name' => $v['site']['name'], 'city' => $v['site']['city']],
                'href' => $wo ? '/work-orders' : '/schedule',
                'editable' => $mayMove && $v['status'] === 'SCHEDULED' && !$wo,
                'meta' => [
                    'kind' => $v['kind'],
                    'durationMinutes' => $v['durationMinutes'],
                    'visit' => [
                        'id' => $v['id'], 'reference' => $v['reference'], 'status' => $v['status'], 'kind' => $v['kind'],
                        'priority' => $v['priority'], 'scheduledAt' => $v['scheduledAt'], 'durationMinutes' => $v['durationMinutes'],
                        'site' => $v['site'], 'serviceType' => $v['serviceType'], 'technician' => $v['technician'], 'team' => $v['team'],
                        'workOrder' => $wo ? ['id' => $wo['id'], 'reference' => $wo['reference'], 'status' => $wo['status']] : null,
                    ],
                ],
            ];
        }
        return ['items' => $items, 'truncated' => count($rows) >= self::SOURCE_CAP];
    }

    private static function inspections(array $w, array $c, string $scope): array
    {
        $and = [['scheduledAt' => ['gte' => $w['from'], 'lt' => $w['to']]]];
        if (!$w['includeCancelled']) $and[] = ['status' => ['not' => 'CANCELLED']];
        if ($w['branchId']) $and[] = ['site' => ['branchId' => $w['branchId']]];
        if ($w['technicianId']) $and[] = ['inspectorId' => $w['technicianId']];
        if ($w['teamId']) $and[] = ['inspector' => ['teamMemberships' => ['some' => ['teamId' => $w['teamId']]]]];
        if ($scope === 'own') $and[] = ['inspectorId' => $c['user']['sub']];
        $rows = App::orm()->inspection->findMany([
            'where' => ['AND' => $and], 'orderBy' => ['scheduledAt' => 'asc'], 'take' => self::SOURCE_CAP,
            'include' => [
                'customer' => ['select' => ['id' => true, 'name' => true]],
                'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
                'inspector' => ['select' => ['id' => true, 'fullName' => true]],
            ],
        ]);
        $mayMove = isset($c['perms']['inspections.write']);
        $items = [];
        foreach ($rows as $i) {
            $end = ($i['completedAt'] && $i['completedAt'] > $i['scheduledAt']) ? $i['completedAt'] : self::addMinutes($i['scheduledAt'], $i['durationMinutes']);
            $items[] = [
                'id' => 'INSPECTION:' . $i['id'], 'type' => 'INSPECTION', 'entityId' => $i['id'],
                'title' => $i['customer']['name'] . ' — ' . $i['site']['name'],
                'reference' => $i['reference'], 'start' => self::iso($i['scheduledAt']), 'end' => self::iso($end), 'allDay' => false,
                'status' => $i['status'], 'technician' => $i['inspector'], 'site' => $i['site'], 'href' => '/inspections',
                'editable' => $mayMove && $i['status'] === 'SCHEDULED',
                'meta' => ['durationMinutes' => $i['durationMinutes']],
            ];
        }
        return ['items' => $items, 'truncated' => count($rows) >= self::SOURCE_CAP];
    }

    private static function renewals(array $w): array
    {
        if (self::personFilter($w)) return ['items' => [], 'truncated' => false];
        $rows = App::orm()->contract->findMany([
            'where' => ['status' => 'ACTIVE', 'endDate' => ['gte' => $w['from'], 'lt' => $w['to']]] + ($w['branchId'] ? ['site' => ['branchId' => $w['branchId']]] : []),
            'orderBy' => ['endDate' => 'asc'], 'take' => self::SOURCE_CAP,
            'include' => [
                'customer' => ['select' => ['id' => true, 'name' => true]],
                'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
            ],
        ]);
        $today = Accounting::date();
        $items = [];
        foreach ($rows as $ct) {
            $day = Accounting::date($ct['endDate']);
            $items[] = [
                'id' => 'CONTRACT_RENEWAL:' . $ct['id'], 'type' => 'CONTRACT_RENEWAL', 'entityId' => $ct['id'],
                'title' => $ct['customer']['name'], 'reference' => $ct['reference'],
                'start' => self::iso($day), 'end' => self::iso($day), 'allDay' => true, 'status' => $ct['status'],
                'site' => $ct['site'], 'href' => '/contracts', 'editable' => false,
                'meta' => ['frequency' => $ct['frequency'], 'daysLeft' => Accounting::daysBetween($today, $day)],
            ];
        }
        return ['items' => $items, 'truncated' => count($rows) >= self::SOURCE_CAP];
    }

    private static function leave(array $w, array $c, string $scope): array
    {
        $sub = $c['user']['sub'];
        $person = [];
        if ($w['branchId']) $person['branchId'] = $w['branchId'];
        if ($w['teamId']) $person['teamMemberships'] = ['some' => ['teamId' => $w['teamId']]];
        $own = [
            ['id' => $sub],
            ['employeeProfile' => ['is' => ['managerId' => $sub]]],
            ['employeeProfile' => ['is' => ['department' => ['is' => ['managerId' => $sub]]]]],
        ];
        $userWhere = $person;
        if ($w['technicianId']) $userWhere['id'] = $w['technicianId'];
        if ($scope === 'own') $userWhere['OR'] = $own;
        $fromDay = self::fromDay($w['from']);
        $orm = App::orm();
        $requests = $orm->leaveRequest->findMany([
            'where' => ['status' => ['in' => ['APPROVED', 'PENDING']], 'startDate' => ['lt' => $w['to']], 'endDate' => ['gte' => $fromDay], 'user' => $userWhere],
            'orderBy' => ['startDate' => 'asc'], 'take' => self::SOURCE_CAP,
            'include' => [
                'user' => ['select' => ['id' => true, 'fullName' => true]],
                'leaveType' => ['select' => ['code' => true, 'nameAr' => true, 'nameEn' => true]],
            ],
        ]);
        $manual = $orm->attendance->findMany([
            'where' => ['status' => ['in' => ['LEAVE', 'SICK']], 'leaveRequestId' => null, 'date' => ['gte' => $fromDay, 'lt' => $w['to']], 'user' => $userWhere],
            'orderBy' => ['date' => 'asc'], 'take' => self::SOURCE_CAP,
            'include' => ['user' => ['select' => ['id' => true, 'fullName' => true]]],
        ]);
        $href = isset($c['perms']['hr.view']) ? '/hr/leave' : '/my-hr';
        $items = [];
        foreach ($requests as $r) {
            $items[] = [
                'id' => 'LEAVE:' . $r['id'], 'type' => 'LEAVE', 'entityId' => $r['id'], 'title' => $r['user']['fullName'],
                'reference' => $r['reference'], 'start' => self::iso($r['startDate']), 'end' => self::iso($r['endDate']),
                'allDay' => true, 'status' => $r['status'], 'technician' => $r['user'], 'href' => $href, 'editable' => false,
                'meta' => ['leaveType' => $r['leaveType'], 'days' => (string)$r['days'], 'halfDay' => $r['halfDay']],
            ];
        }
        foreach ($manual as $a) {
            $items[] = [
                'id' => 'LEAVE:attendance:' . $a['id'], 'type' => 'LEAVE', 'entityId' => $a['id'], 'title' => $a['user']['fullName'],
                'start' => self::iso($a['date']), 'end' => self::iso($a['date']), 'allDay' => true, 'status' => 'APPROVED',
                'technician' => $a['user'], 'href' => isset($c['perms']['staff.read']) ? '/staff' : $href, 'editable' => false,
                'meta' => ['attendanceStatus' => $a['status']],
            ];
        }
        return ['items' => $items, 'truncated' => count($requests) >= self::SOURCE_CAP || count($manual) >= self::SOURCE_CAP];
    }

    private static function credentials(array $w, array $c, string $scope): array
    {
        $user = [];
        if ($w['branchId']) $user['branchId'] = $w['branchId'];
        if ($w['teamId']) $user['teamMemberships'] = ['some' => ['teamId' => $w['teamId']]];
        $where = ['expiresOn' => ['gte' => self::fromDay($w['from']), 'lt' => $w['to']]];
        if ($scope === 'own') $where['userId'] = $c['user']['sub'];
        if ($w['technicianId']) $where['userId'] = $w['technicianId'];
        $where['user'] = $user;
        $rows = App::orm()->staffCredential->findMany([
            'where' => $where, 'orderBy' => ['expiresOn' => 'asc'], 'take' => self::SOURCE_CAP,
            'include' => ['user' => ['select' => ['id' => true, 'fullName' => true]]],
        ]);
        $items = [];
        foreach ($rows as $cr) {
            $day = Accounting::date($cr['expiresOn']);
            $items[] = [
                'id' => 'CREDENTIAL_EXPIRY:' . $cr['id'], 'type' => 'CREDENTIAL_EXPIRY', 'entityId' => $cr['id'],
                'title' => $cr['name'] . ' — ' . $cr['user']['fullName'], 'reference' => $cr['reference'],
                'start' => self::iso($day), 'end' => self::iso($day), 'allDay' => true, 'technician' => $cr['user'],
                'href' => isset($c['perms']['staff.read']) ? '/staff' : '/my-hr', 'editable' => false,
                'meta' => ['kind' => $cr['kind']],
            ];
        }
        return ['items' => $items, 'truncated' => count($rows) >= self::SOURCE_CAP];
    }

    private static function events(array $w, array $c, string $scope): array
    {
        $and = [['startsAt' => ['lt' => $w['to']]], ['endsAt' => ['gte' => self::fromDay($w['from'])]]];
        if ($scope === 'own') $and[] = self::eventVisibility($c);
        if ($w['technicianId']) $and[] = ['assigneeId' => $w['technicianId']];
        if ($w['teamId']) $and[] = ['teamId' => $w['teamId']];
        if ($w['branchId']) {
            $and[] = ['OR' => [
                ['branchId' => $w['branchId']],
                ['branchId' => null, 'teamId' => null, 'assigneeId' => null],
                ['site' => ['branchId' => $w['branchId']]],
                ['team' => ['branchId' => $w['branchId']]],
                ['assignee' => ['branchId' => $w['branchId']]],
            ]];
        }
        $rows = App::orm()->calendarEvent->findMany([
            'where' => ['AND' => $and], 'orderBy' => ['startsAt' => 'asc'], 'take' => self::SOURCE_CAP,
            'include' => [
                'assignee' => ['select' => ['id' => true, 'fullName' => true]],
                'team' => ['select' => ['id' => true, 'name' => true]],
                'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
                'branch' => ['select' => ['id' => true, 'nameAr' => true, 'nameEn' => true]],
                'createdBy' => ['select' => ['id' => true, 'fullName' => true]],
            ],
        ]);
        $items = [];
        foreach ($rows as $e) {
            $task = $e['kind'] === 'TASK';
            $mayEdit = self::mayEdit($e, $c);
            $items[] = [
                'id' => ($task ? 'TASK' : 'EVENT') . ':' . $e['id'], 'type' => $task ? 'TASK' : 'EVENT', 'entityId' => $e['id'],
                'title' => $e['title'], 'start' => self::iso($e['startsAt']), 'end' => self::iso($e['endsAt']), 'allDay' => $e['allDay'],
                'status' => $task ? ($e['completedAt'] ? 'DONE' : 'OPEN') : null,
                'technician' => $e['assignee'], 'team' => $e['team'], 'site' => $e['site'], 'href' => '/calendar',
                'editable' => $mayEdit,
                'meta' => [
                    'kind' => $e['kind'], 'description' => $e['description'], 'location' => $e['location'], 'completedAt' => $e['completedAt'],
                    'branch' => $e['branch'], 'createdBy' => $e['createdBy'], 'assigneeId' => $e['assigneeId'], 'teamId' => $e['teamId'],
                    'branchId' => $e['branchId'], 'siteId' => $e['siteId'],
                    'canComplete' => $task && ($mayEdit || $e['assigneeId'] === $c['user']['sub']),
                ],
            ];
        }
        return ['items' => $items, 'truncated' => count($rows) >= self::SOURCE_CAP];
    }

    // --- events -----------------------------------------------------------

    private static function assertMayTarget(array $target, array $c): void
    {
        if (isset($c['perms']['calendar.manageEvents'])) return;
        if (($target['kind'] ?? null) === 'HOLIDAY') throw HttpException::forbidden('Only a manager can add a holiday');
        if (($target['assigneeId'] ?? null) !== $c['user']['sub'] || !empty($target['teamId']) || !empty($target['branchId'])) {
            throw HttpException::forbidden("Only a manager can put events on someone else's calendar");
        }
    }

    /** @return array{startsAt:\DateTimeImmutable,endsAt:\DateTimeImmutable} */
    private static function times(bool $allDay, string|\DateTimeInterface $startsAt, string|\DateTimeInterface $endsAt): array
    {
        $conv = fn ($v) => $allDay
            ? Accounting::date($v)
            : ($v instanceof \DateTimeInterface ? \DateTimeImmutable::createFromInterface($v) : Clock::parse($v));
        $start = $conv($startsAt);
        $end = $conv($endsAt);
        if ($end < $start) throw HttpException::badRequest('An event cannot end before it starts');
        return ['startsAt' => $start, 'endsAt' => $end];
    }

    private static function assertTargetsExist(array $dto): void
    {
        $orm = App::orm();
        $checks = [
            ['assigneeId', 'user', 'Assignee'], ['teamId', 'team', 'Team'], ['branchId', 'branch', 'Branch'], ['siteId', 'site', 'Site'],
        ];
        foreach ($checks as [$key, $model, $label]) {
            $id = $dto[$key] ?? null;
            if ($id && !$orm->$model->count(['where' => ['id' => $id]])) throw HttpException::notFound("$label not found");
        }
    }

    private static function uuid(string $id): void
    {
        if (!preg_match(self::UUID_RE, $id)) throw HttpException::badRequest('Validation failed (uuid is expected)');
    }

    private static function eventRules(): array
    {
        return [
            'title' => 'req|string|min:2|max:191', 'kind' => 'opt|enum:CalendarEventKind', 'description' => 'opt|string|max:5000',
            'location' => 'opt|string|max:191', 'startsAt' => 'req|date', 'endsAt' => 'req|date', 'allDay' => 'opt|bool',
            'assigneeId' => 'opt|uuid', 'teamId' => 'opt|uuid', 'branchId' => 'opt|uuid', 'siteId' => 'opt|uuid',
        ];
    }

    public static function register(Router $r): void
    {
        $perm = ['calendar.view'];

        $r->get('/calendar', function (Request $req) {
            $q = $req->query;
            $sources = [];
            if (isset($q['sources'])) {
                $sources = array_values(array_filter(array_map('trim', explode(',', (string)$q['sources'])), fn ($s) => $s !== ''));
                foreach ($sources as $s) {
                    if (!in_array($s, self::SOURCES, true)) {
                        throw HttpException::badRequest(['each value in sources must be one of the following values: ' . implode(', ', self::SOURCES)]);
                    }
                }
            }
            $q['sources'] = $sources;
            return self::feed($q, $req->user);
        }, ['perm' => $perm, 'query' => [
            'from' => 'req|date', 'to' => 'req|date', 'sources' => 'opt|string', 'branchId' => 'opt|uuid', 'teamId' => 'opt|uuid',
            'technicianId' => 'opt|uuid', 'includeCancelled' => 'opt|bool',
        ]]);

        $r->post('/calendar/events', function (Request $req) {
            $dto = $req->body;
            $user = $req->user;
            $c = self::caller($user);
            $manager = isset($c['perms']['calendar.manageEvents']);
            $assigneeId = array_key_exists('assigneeId', $dto) ? $dto['assigneeId'] : ($manager ? null : $user['sub']);
            $target = ['assigneeId' => $assigneeId] + $dto;
            self::assertMayTarget($target, $c);
            self::assertTargetsExist($target);
            $allDay = $dto['allDay'] ?? false;
            return App::orm()->calendarEvent->create(['data' => [
                'kind' => $dto['kind'] ?? 'OTHER',
                'title' => trim($dto['title']),
                'description' => self::orNull($dto['description'] ?? null),
                'location' => self::orNull($dto['location'] ?? null),
                'allDay' => $allDay,
            ] + self::times($allDay, $dto['startsAt'], $dto['endsAt']) + [
                'assigneeId' => $assigneeId,
                'teamId' => $dto['teamId'] ?? null,
                'branchId' => $dto['branchId'] ?? null,
                'siteId' => $dto['siteId'] ?? null,
                'createdById' => $user['sub'],
            ]]);
        }, ['perm' => $perm, 'body' => self::eventRules()]);

        $r->patch('/calendar/events/:id', function (Request $req) {
            $id = $req->param('id');
            self::uuid($id);
            $orm = App::orm();
            $user = $req->user;
            $event = $orm->calendarEvent->findUnique(['where' => ['id' => $id]]);
            if (!$event) throw HttpException::notFound('Event not found');
            $c = self::caller($user);
            $changes = $req->body;
            $completed = array_key_exists('completed', $changes) ? $changes['completed'] : null;
            unset($changes['completed']);
            $editsMore = count($changes) > 0;

            if (!self::mayEdit($event, $c)) {
                $mayComplete = $event['kind'] === 'TASK' && $event['assigneeId'] === $user['sub'];
                if (!$mayComplete || $editsMore || $completed === null) throw HttpException::forbidden('Only the organiser can change this event');
            }

            $next = [
                'kind' => $changes['kind'] ?? $event['kind'],
                'assigneeId' => array_key_exists('assigneeId', $changes) ? $changes['assigneeId'] : $event['assigneeId'],
                'teamId' => array_key_exists('teamId', $changes) ? $changes['teamId'] : $event['teamId'],
                'branchId' => array_key_exists('branchId', $changes) ? $changes['branchId'] : $event['branchId'],
            ];
            $retargeted = isset($changes['kind']) || array_key_exists('assigneeId', $changes) || array_key_exists('teamId', $changes) || array_key_exists('branchId', $changes);
            if ($retargeted) self::assertMayTarget($next, $c);
            self::assertTargetsExist($changes);

            $allDay = $changes['allDay'] ?? $event['allDay'];
            $moved = array_key_exists('startsAt', $changes) || array_key_exists('endsAt', $changes) || array_key_exists('allDay', $changes);
            $data = [];
            if (array_key_exists('title', $changes)) $data['title'] = trim((string)$changes['title']);
            if (array_key_exists('kind', $changes)) $data['kind'] = $changes['kind'];
            if (array_key_exists('description', $changes)) $data['description'] = self::orNull($changes['description']);
            if (array_key_exists('location', $changes)) $data['location'] = self::orNull($changes['location']);
            if (array_key_exists('siteId', $changes)) $data['siteId'] = $changes['siteId'];
            if ($retargeted) $data += ['assigneeId' => $next['assigneeId'], 'teamId' => $next['teamId'], 'branchId' => $next['branchId']];
            if ($moved) {
                $data['allDay'] = $allDay;
                $data += self::times($allDay, $changes['startsAt'] ?? $event['startsAt'], $changes['endsAt'] ?? $event['endsAt']);
            }
            if ($completed !== null) $data['completedAt'] = $completed ? ($event['completedAt'] ?? Orm::now()) : null;
            return $orm->calendarEvent->update(['where' => ['id' => $id], 'data' => $data]);
        }, ['perm' => $perm, 'body' => array_map(fn ($rule) => preg_replace('/^req/', 'opt', $rule), self::eventRules()) + ['completed' => 'opt|bool']]);

        $r->delete('/calendar/events/:id', function (Request $req) {
            $id = $req->param('id');
            self::uuid($id);
            $orm = App::orm();
            $event = $orm->calendarEvent->findUnique(['where' => ['id' => $id]]);
            if (!$event) throw HttpException::notFound('Event not found');
            $c = self::caller($req->user);
            if (!self::mayEdit($event, $c)) throw HttpException::forbidden('Only the organiser can delete this event');
            $orm->calendarEvent->delete(['where' => ['id' => $id]]);
            return ['success' => true];
        }, ['perm' => $perm]);
    }
}
