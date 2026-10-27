<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Clock;
use Ipcms\Support\HrDates;

final class StaffModule
{
    private const DAY_MS = 86400;

    /** Everyone, with their credentials and whether each one still stands. */
    private static function staff(): array
    {
        $users = App::orm()->user->findMany([
            'where' => ['isActive' => true],
            'orderBy' => ['fullName' => 'asc'],
            'select' => [
                'id' => true, 'fullName' => true, 'email' => true,
                'role' => ['select' => ['name' => true]],
                'branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                'credentials' => ['orderBy' => ['expiresOn' => 'asc']],
            ],
        ]);
        $now = Orm::now();
        $soon = $now->modify('+' . (60 * self::DAY_MS) . ' seconds');
        return array_map(fn ($u) => [
            'id' => $u['id'], 'fullName' => $u['fullName'], 'email' => $u['email'], 'role' => $u['role']['name'], 'branch' => $u['branch'],
            'credentials' => array_map(fn ($c) => $c + [
                'expired' => $c['expiresOn'] ? $c['expiresOn'] < $now : false,
                'expiringSoon' => $c['expiresOn'] ? ($c['expiresOn'] >= $now && $c['expiresOn'] <= $soon) : false,
            ], $u['credentials']),
        ], $users);
    }

    private static function expiring(float $withinDays): array
    {
        $now = Orm::now();
        $horizon = $now->modify('+' . (int)round($withinDays * self::DAY_MS) . ' seconds');
        $rows = App::orm()->staffCredential->findMany([
            'where' => ['expiresOn' => ['not' => null, 'lte' => $horizon]],
            'orderBy' => ['expiresOn' => 'asc'],
            'include' => ['user' => ['select' => ['id' => true, 'fullName' => true, 'role' => ['select' => ['name' => true]]]]],
        ]);
        return array_map(fn ($c) => [
            'id' => $c['id'], 'name' => $c['name'], 'kind' => $c['kind'], 'issuer' => $c['issuer'], 'expiresOn' => $c['expiresOn'],
            'expired' => $c['expiresOn'] ? $c['expiresOn'] < $now : false,
            'user' => ['id' => $c['user']['id'], 'fullName' => $c['user']['fullName'], 'role' => $c['user']['role']['name']],
        ], $rows);
    }

    /** Upserted per person per day: correcting a record replaces it. */
    private static function recordAttendance(array $dto, array $actor): array
    {
        $orm = App::orm();
        if (!$orm->user->findUnique(['where' => ['id' => $dto['userId']]])) throw HttpException::notFound('User not found');
        $date = HrDates::dayOf($dto['date']);
        $data = [
            'status' => $dto['status'],
            'checkInAt' => !empty($dto['checkInAt']) ? Clock::parse($dto['checkInAt']) : null,
            'checkOutAt' => !empty($dto['checkOutAt']) ? Clock::parse($dto['checkOutAt']) : null,
            'recordedById' => $actor['sub'],
            'leaveRequestId' => null,
        ];
        if (array_key_exists('notes', $dto)) $data['notes'] = $dto['notes'];
        return $orm->attendance->upsert([
            'where' => ['userId_date' => ['userId' => $dto['userId'], 'date' => $date]],
            'create' => ['userId' => $dto['userId'], 'date' => $date] + $data,
            'update' => $data,
            'include' => ['user' => ['select' => ['id' => true, 'fullName' => true]]],
        ]);
    }

    /** The day's register; people with no row are listed as unrecorded (status null). */
    private static function attendanceFor(?string $dateISO): array
    {
        $orm = App::orm();
        $date = HrDates::dayOf($dateISO ?? Orm::now()->format('Y-m-d\TH:i:s.v\Z'));
        $staff = $orm->user->findMany([
            'where' => ['isActive' => true], 'orderBy' => ['fullName' => 'asc'],
            'select' => ['id' => true, 'fullName' => true, 'role' => ['select' => ['name' => true]]],
        ]);
        $byUser = [];
        foreach ($orm->attendance->findMany(['where' => ['date' => $date]]) as $r) $byUser[$r['userId']] = $r;
        return [
            'date' => $date->format('Y-m-d\TH:i:s.v\Z'),
            'people' => array_map(function ($p) use ($byUser) {
                $row = $byUser[$p['id']] ?? null;
                return [
                    'userId' => $p['id'], 'fullName' => $p['fullName'], 'role' => $p['role']['name'],
                    'status' => $row['status'] ?? null, 'checkInAt' => $row['checkInAt'] ?? null,
                    'checkOutAt' => $row['checkOutAt'] ?? null, 'notes' => $row['notes'] ?? null,
                ];
            }, $staff),
        ];
    }

    private static function addCredential(array $dto): array
    {
        $orm = App::orm();
        if (!$orm->user->findUnique(['where' => ['id' => $dto['userId']]])) throw HttpException::notFound('User not found');
        $data = $dto;
        $data['issuedOn'] = Clock::parse($dto['issuedOn']);
        $data['expiresOn'] = !empty($dto['expiresOn']) ? Clock::parse($dto['expiresOn']) : null;
        return $orm->staffCredential->create(['data' => $data]);
    }

    public static function register(Router $r): void
    {
        $r->get('/staff', fn () => self::staff(), ['perm' => ['staff.read']]);

        $r->get('/staff/expiring-credentials', fn (Request $req) => self::expiring(
            isset($req->query['withinDays']) && $req->query['withinDays'] !== '' ? (float)$req->query['withinDays'] : 60.0
        ), ['perm' => ['staff.read'], 'query' => ['withinDays' => 'opt|string']]);

        $r->get('/staff/attendance', fn (Request $req) => self::attendanceFor($req->query['date'] ?? null), [
            'perm' => ['staff.read'], 'query' => ['date' => 'opt|string'],
        ]);

        $r->post('/staff/attendance', fn (Request $req) => self::recordAttendance($req->body, $req->user), [
            'perm' => ['staff.recordAttendance'],
            'body' => [
                'userId' => 'req|uuid', 'date' => 'req|date', 'status' => 'req|enum:AttendanceStatus',
                'checkInAt' => 'opt|date', 'checkOutAt' => 'opt|date', 'notes' => 'opt|string',
            ],
        ]);

        $r->post('/staff/credentials', fn (Request $req) => self::addCredential($req->body), [
            'perm' => ['staff.manageCredentials'],
            'body' => [
                'userId' => 'req|uuid', 'kind' => 'req|enum:CredentialKind', 'name' => 'req|string|min:2', 'issuedOn' => 'req|date',
                'issuer' => 'opt|string', 'expiresOn' => 'opt|date', 'reference' => 'opt|string', 'notes' => 'opt|string',
            ],
        ]);

        $r->delete('/staff/credentials/:id', function (Request $req) {
            $orm = App::orm();
            if (!$orm->staffCredential->findUnique(['where' => ['id' => $req->param('id')]])) throw HttpException::notFound('Credential not found');
            $orm->staffCredential->delete(['where' => ['id' => $req->param('id')]]);
            return ['success' => true];
        }, ['perm' => ['staff.manageCredentials']]);
    }
}
