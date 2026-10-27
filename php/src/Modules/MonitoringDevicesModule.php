<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Http\Validator;
use Ipcms\Orm\Orm;
use Ipcms\Support\Accounting;
use Ipcms\Support\PdfJson;
use Ipcms\Support\QaScoring;
use Ipcms\Support\ReportWindow;

/**
 * Monitoring devices (manual §2 and §12: المصائد ومحطات الطعوم): a site's bait
 * stations and traps, each with a per-site code, a zone, an optional GPS
 * position, and one reading per visit. Readings are saved as the technician
 * walks the round, separately from completing the work order.
 */
final class MonitoringDevicesModule
{
    private const DEVICE_CODE = '/^[A-Z0-9][A-Z0-9._-]{0,31}$/';
    private const CODE_MESSAGE = 'Use letters, digits, dot, dash or underscore';
    private const MAX_DEVICES = 2000;
    private const DEVICE_TYPES = ['RODENT_BAIT_STATION', 'RODENT_TRAP', 'INSECT_LIGHT_TRAP', 'GLUE_BOARD', 'PHEROMONE_TRAP', 'OTHER'];
    private const RANK = ['LOW' => 1, 'MEDIUM' => 2, 'HIGH' => 3, 'CRITICAL' => 4];

    private static function deviceInclude(): array
    {
        return ['area' => ['select' => ['id' => true, 'name' => true, 'kind' => true]]];
    }

    // --- request helpers ----------------------------------------------------

    /** ParseUUIDPipe: any UUID version. */
    private static function uuid(Request $req, string $name): string
    {
        $v = $req->param($name);
        if (!preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $v)) throw HttpException::badRequest('Validation failed (uuid is expected)');
        return $v;
    }

    /** @Transform(upper) on a code-like string. */
    private static function upper(array $body, string $key): array
    {
        if (isset($body[$key]) && is_string($body[$key])) $body[$key] = strtoupper(trim($body[$key]));
        return $body;
    }

    private static function deviceRules(bool $partial): array
    {
        $r = $partial ? 'opt' : 'req';
        return [
            'code' => "$r|string", 'type' => "$r|enum:MonitoringDeviceType", 'placement' => 'opt|enum:DevicePlacement', 'areaId' => 'opt|uuid',
            'locationNote' => 'opt|string|max:191', 'latitude' => 'opt|num|min:-90|max:90', 'longitude' => 'opt|num|min:-180|max:180',
            'locationAccuracyM' => 'opt|num|min:0|max:5000', 'installedAt' => 'opt|date', 'notes' => 'opt|string|max:2000',
        ];
    }

    /** Validates a body whose `code` is upper-cased first and must match the device-code pattern. */
    private static function deviceBody(Request $req, bool $partial, array $extra = []): array
    {
        $body = self::upper($req->body, 'code');
        $errors = [];
        $out = [];
        try {
            $out = Validator::validate($body, self::deviceRules($partial) + $extra);
        } catch (HttpException $e) {
            $errors = is_array($e->payload) ? array_values($e->payload) : [$e->getMessage()];
        }
        $hasCode = array_key_exists('code', $body) && $body['code'] !== null;
        if (($hasCode || !$partial) && !(is_string($body['code'] ?? null) && preg_match(self::DEVICE_CODE, $body['code']))) {
            array_unshift($errors, self::CODE_MESSAGE);
        }
        if ($errors) throw HttpException::badRequest($errors);
        return $out;
    }

    // --- device-rules.ts ------------------------------------------------------

    private static function readingProblem(string $type, array $r): ?string
    {
        $unreadable = $r['condition'] === 'MISSING' || $r['condition'] === 'INACCESSIBLE';
        $activity = $r['activity'] ?? null;
        $catch = $r['catchCount'] ?? null;
        $bait = $r['baitConsumedPct'] ?? null;
        if ($unreadable) {
            if ($activity) return 'A missing or inaccessible device has no activity';
            if ($catch !== null || $bait !== null) return 'A missing or inaccessible device has no catch or consumption';
        }
        if (!empty($r['pestTypeId']) && !$activity) return 'A pest can only be named when activity was seen';
        if ($type === 'RODENT_BAIT_STATION') {
            if ($catch !== null) return 'A bait station records bait consumed, not a catch count';
        } elseif ($bait !== null || !empty($r['baitReplaced'])) {
            return 'Only a bait station records bait';
        }
        return null;
    }

    /** @return list<string> */
    private static function bulkCodes(string $prefix, int $start, int $count, int $pad): array
    {
        $p = strtoupper(trim($prefix));
        $joiner = $p === '' || preg_match('/[-._]$/', $p) ? '' : '-';
        $out = [];
        for ($i = 0; $i < $count; $i++) $out[] = $p . $joiner . str_pad((string)($start + $i), $pad, '0', STR_PAD_LEFT);
        return $out;
    }

    private static function coordinatePair(mixed $lat, mixed $lng): void
    {
        if (($lat !== null) !== ($lng !== null)) throw HttpException::badRequest('Latitude and longitude must be given together');
    }

    private static function maxSeverity(?string $a, ?string $b): ?string
    {
        if (!$b) return $a;
        if (!$a) return $b;
        return self::RANK[$b] > self::RANK[$a] ? $b : $a;
    }

    // --- lookups ----------------------------------------------------------------

    private static function site(string $siteId): array
    {
        $site = App::orm()->site->findUnique([
            'where' => ['id' => $siteId],
            'select' => ['id' => true, 'name' => true, 'city' => true, 'latitude' => true, 'longitude' => true, 'customer' => ['select' => ['id' => true, 'name' => true]]],
        ]);
        return $site ?? throw HttpException::notFound('Site not found');
    }

    private static function assertAreaOnSite(string $siteId, ?string $areaId): void
    {
        if (!$areaId) return;
        $area = App::orm()->siteArea->findUnique(['where' => ['id' => $areaId], 'select' => ['siteId' => true]]);
        if (!$area || $area['siteId'] !== $siteId) throw HttpException::badRequest('The selected area belongs to another site');
    }

    private static function device(string $siteId, string $deviceId): array
    {
        $d = App::orm()->monitoringDevice->findUnique([
            'where' => ['id' => $deviceId],
            'include' => self::deviceInclude() + ['_count' => ['select' => ['readings' => true]]],
        ]);
        if (!$d || $d['siteId'] !== $siteId) throw HttpException::notFound('Device not found');
        return $d;
    }

    private static function assertCodeFree(string $siteId, array $codes, ?string $exceptId = null): void
    {
        $where = ['siteId' => $siteId, 'code' => ['in' => $codes]];
        if ($exceptId) $where['id'] = ['not' => $exceptId];
        $taken = App::orm()->monitoringDevice->findMany(['where' => $where, 'select' => ['code' => true]]);
        if ($taken) throw HttpException::conflict('Code already used at this site: ' . implode(', ', array_column($taken, 'code')));
    }

    // --- devices ------------------------------------------------------------------

    /** The devices on a QR label sheet, in code order: the given ones, else every active device (monitoring-devices.module.ts labels()). */
    private static function labels(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $dto = Validator::validate($req->body, ['locale' => 'req|in:ar,en', 'deviceIds' => ['opt|arr|max:500', 'of' => 'uuid']]);
        if (!PdfJson::wants($req)) throw PdfJson::unavailable();
        $site = self::site($siteId);
        $ids = $dto['deviceIds'] ?? [];
        $devices = App::orm()->monitoringDevice->findMany([
            'where' => $ids ? ['siteId' => $siteId, 'id' => ['in' => $ids]] : ['siteId' => $siteId, 'isActive' => true],
            'include' => ['area' => ['select' => ['name' => true]]],
            'orderBy' => ['code' => 'asc'],
            'take' => 500,
        ]);
        if (!$devices) throw HttpException::badRequest('There are no devices to label');
        return PdfJson::source('labels', $dto['locale'], [
            'siteName' => $site['name'],
            'customerName' => $site['customer']['name'],
            'devices' => array_map(fn ($d) => [
                'id' => $d['id'], 'code' => $d['code'], 'type' => $d['type'], 'placement' => $d['placement'],
                'areaName' => $d['area']['name'] ?? null,
            ], $devices),
        ]);
    }

    private static function listDevices(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        self::site($siteId);
        $f = $req->query;
        $active = ($f['active'] ?? '') !== '' ? $f['active'] : 'true';
        $type = in_array($f['type'] ?? null, self::DEVICE_TYPES, true) ? $f['type'] : null;
        $q = isset($f['q']) ? QaScoring::jsTrim((string)$f['q']) : '';
        $where = ['siteId' => $siteId];
        if ($active !== 'all') $where['isActive'] = $active !== 'false';
        if ($type) $where['type'] = $type;
        if (!empty($f['areaId'])) $where['areaId'] = $f['areaId'];
        if ($q !== '') $where['OR'] = [['code' => ['contains' => $q]], ['locationNote' => ['contains' => $q]]];
        return App::orm()->monitoringDevice->findMany([
            'where' => $where, 'include' => self::deviceInclude(), 'orderBy' => ['code' => 'asc'], 'take' => self::MAX_DEVICES,
        ]);
    }

    private static function createDevice(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $dto = self::deviceBody($req, false);
        self::site($siteId);
        self::assertAreaOnSite($siteId, $dto['areaId'] ?? null);
        self::coordinatePair($dto['latitude'] ?? null, $dto['longitude'] ?? null);
        self::assertCodeFree($siteId, [$dto['code']]);
        $located = ($dto['latitude'] ?? null) !== null;
        $data = $dto + ['siteId' => $siteId, 'locatedAt' => $located ? Orm::now() : null];
        if (!empty($dto['installedAt'])) $data['installedAt'] = Accounting::parse($dto['installedAt']);
        else unset($data['installedAt']);
        return App::orm()->monitoringDevice->create(['data' => $data, 'include' => self::deviceInclude()]);
    }

    private static function bulkCreate(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $dto = Validator::validate(self::upper($req->body, 'prefix'), [
            'type' => 'req|enum:MonitoringDeviceType', 'prefix' => 'req|string', 'start' => 'opt|int|min:1|max:99999',
            'count' => 'req|int|min:1|max:200', 'pad' => 'opt|int|min:1|max:4', 'placement' => 'opt|enum:DevicePlacement', 'areaId' => 'opt|uuid',
        ]);
        if (!preg_match('/^[A-Z0-9._-]{0,16}$/', $dto['prefix'])) throw HttpException::badRequest('prefix must match /^[A-Z0-9._-]{0,16}$/ regular expression');
        self::site($siteId);
        self::assertAreaOnSite($siteId, $dto['areaId'] ?? null);
        $codes = self::bulkCodes($dto['prefix'], $dto['start'] ?? 1, $dto['count'], $dto['pad'] ?? 3);
        foreach ($codes as $c) if (!preg_match(self::DEVICE_CODE, $c)) throw HttpException::badRequest('The prefix makes an invalid code');
        self::assertCodeFree($siteId, $codes);
        return App::orm()->transaction(function (Orm $tx) use ($siteId, $codes, $dto) {
            $tx->monitoringDevice->createMany(['data' => array_map(fn ($code) => [
                'siteId' => $siteId, 'code' => $code, 'type' => $dto['type'], 'placement' => $dto['placement'] ?? 'INTERNAL', 'areaId' => $dto['areaId'] ?? null,
            ], $codes)]);
            return $tx->monitoringDevice->findMany([
                'where' => ['siteId' => $siteId, 'code' => ['in' => $codes]], 'include' => self::deviceInclude(), 'orderBy' => ['code' => 'asc'],
            ]);
        });
    }

    private static function updateDevice(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $deviceId = self::uuid($req, 'deviceId');
        $dto = self::deviceBody($req, true, ['isActive' => 'opt|bool']);
        $device = self::device($siteId, $deviceId);
        if (array_key_exists('areaId', $dto)) self::assertAreaOnSite($siteId, $dto['areaId']);
        $lat = array_key_exists('latitude', $dto) ? $dto['latitude'] : $device['latitude'];
        $lng = array_key_exists('longitude', $dto) ? $dto['longitude'] : $device['longitude'];
        self::coordinatePair($lat, $lng);
        if (!empty($dto['code']) && $dto['code'] !== $device['code']) self::assertCodeFree($siteId, [$dto['code']], $deviceId);
        $rest = $dto;
        unset($rest['isActive'], $rest['installedAt']);
        $data = $rest;
        if (!empty($dto['installedAt'])) $data['installedAt'] = Accounting::parse($dto['installedAt']);
        if (array_key_exists('latitude', $dto) || array_key_exists('longitude', $dto)) $data['locatedAt'] = Orm::now();
        if (array_key_exists('isActive', $dto) && $dto['isActive'] !== $device['isActive']) {
            $data['isActive'] = $dto['isActive'];
            $data['retiredAt'] = $dto['isActive'] ? null : Orm::now();
        }
        return App::orm()->monitoringDevice->update(['where' => ['id' => $deviceId], 'data' => $data, 'include' => self::deviceInclude()]);
    }

    /** Pins a device; a technician only at a site where they are on a job right now. */
    private static function setLocation(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $deviceId = self::uuid($req, 'deviceId');
        $dto = Validator::validate($req->body, [
            'latitude' => 'req|num|min:-90|max:90', 'longitude' => 'req|num|min:-180|max:180', 'accuracyM' => 'opt|num|min:0|max:5000',
        ]);
        $orm = App::orm();
        self::device($siteId, $deviceId);
        if (!App::permissions()->has($req->user, 'devices.manage')) {
            $onSite = $orm->visit->count(['where' => ['siteId' => $siteId, 'technicianId' => $req->user['sub'], 'status' => 'IN_PROGRESS']]);
            if (!$onSite) throw HttpException::forbidden('Devices can be pinned only during a job at this site');
        }
        return $orm->monitoringDevice->update(['where' => ['id' => $deviceId], 'data' => [
            'latitude' => $dto['latitude'], 'longitude' => $dto['longitude'], 'locationAccuracyM' => $dto['accuracyM'] ?? null, 'locatedAt' => Orm::now(),
        ], 'include' => self::deviceInclude()]);
    }

    private static function clearLocation(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $deviceId = self::uuid($req, 'deviceId');
        self::device($siteId, $deviceId);
        return App::orm()->monitoringDevice->update(['where' => ['id' => $deviceId], 'data' => [
            'latitude' => null, 'longitude' => null, 'locationAccuracyM' => null, 'locatedAt' => null,
        ], 'include' => self::deviceInclude()]);
    }

    private static function removeDevice(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $deviceId = self::uuid($req, 'deviceId');
        $device = self::device($siteId, $deviceId);
        if ($device['_count']['readings']) throw HttpException::badRequest("This device has {$device['_count']['readings']} readings; retire it instead");
        App::orm()->monitoringDevice->delete(['where' => ['id' => $deviceId]]);
        return ['success' => true];
    }

    private static function history(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $deviceId = self::uuid($req, 'deviceId');
        self::device($siteId, $deviceId);
        $raw = $req->query['take'] ?? null;
        $take = ($raw !== null && $raw !== '') ? (is_numeric($raw) ? (float)$raw : NAN) : 20.0;
        $n = is_finite($take) ? (int)min(max((int)$take, 1), 100) : 20;
        return App::orm()->deviceReading->findMany([
            'where' => ['deviceId' => $deviceId], 'orderBy' => ['recordedAt' => 'desc'], 'take' => $n,
            'include' => [
                'pestType' => ['select' => ['id' => true, 'nameEn' => true, 'nameAr' => true]],
                'recordedBy' => ['select' => ['id' => true, 'fullName' => true]],
                'workOrder' => ['select' => [
                    'id' => true, 'reference' => true,
                    'visit' => ['select' => ['scheduledAt' => true, 'technician' => ['select' => ['id' => true, 'fullName' => true]]]],
                ]],
            ],
        ]);
    }

    // --- the device round on a work order ---------------------------------------------

    private static function workOrder(string $workOrderId): array
    {
        $wo = App::orm()->workOrder->findUnique([
            'where' => ['id' => $workOrderId],
            'select' => [
                'id' => true, 'reference' => true, 'status' => true,
                'visit' => ['select' => [
                    'siteId' => true, 'technicianId' => true,
                    'site' => ['select' => ['id' => true, 'name' => true, 'latitude' => true, 'longitude' => true]],
                ]],
            ],
        ]);
        return $wo ?? throw HttpException::notFound('Work order not found');
    }

    /** The same rule as completing the work order. */
    private static function assertMayRecord(array $wo, Request $req): void
    {
        if ($wo['status'] === 'APPROVED' || $wo['status'] === 'CLOSED') throw HttpException::badRequest('This work order is already closed');
        if ($wo['visit']['technicianId'] && $wo['visit']['technicianId'] !== $req->user['sub'] && !App::permissions()->has($req->user, 'workOrders.actForOthers')) {
            throw HttpException::forbidden('This work order belongs to another technician');
        }
    }

    private static function round(Request $req): array
    {
        $workOrderId = self::uuid($req, 'workOrderId');
        $orm = App::orm();
        $wo = self::workOrder($workOrderId);
        $devices = $orm->monitoringDevice->findMany([
            'where' => ['siteId' => $wo['visit']['siteId'], 'OR' => [['isActive' => true], ['readings' => ['some' => ['workOrderId' => $workOrderId]]]]],
            'include' => self::deviceInclude(), 'orderBy' => ['code' => 'asc'], 'take' => self::MAX_DEVICES,
        ]);
        $readings = $orm->deviceReading->findMany([
            'where' => ['workOrderId' => $workOrderId],
            'include' => ['pestType' => ['select' => ['id' => true, 'nameEn' => true, 'nameAr' => true]]],
        ]);
        $byDevice = [];
        foreach ($readings as $r) $byDevice[$r['deviceId']] = $r;
        return [
            'workOrder' => ['id' => $wo['id'], 'reference' => $wo['reference'], 'status' => $wo['status']],
            'site' => $wo['visit']['site'],
            'progress' => ['total' => count($devices), 'checked' => count($readings)],
            'devices' => array_map(fn ($d) => $d + ['reading' => $byDevice[$d['id']] ?? null], $devices),
        ];
    }

    private static function readingRules(): array
    {
        return [
            'deviceId' => 'req|uuid', 'condition' => 'req|enum:DeviceCondition', 'activity' => 'opt|enum:SeverityLevel', 'pestTypeId' => 'opt|uuid',
            'catchCount' => 'opt|int|min:0|max:100000', 'baitConsumedPct' => 'opt|int|min:0|max:100', 'baitReplaced' => 'opt|bool',
            'deviceReplaced' => 'opt|bool', 'scanned' => 'opt|bool', 'notes' => 'opt|string|max:500',
        ];
    }

    private static function saveReadings(Request $req): array
    {
        $workOrderId = self::uuid($req, 'workOrderId');
        $dto = Validator::validate($req->body, ['readings' => ['req|arr|min:1|max:200', 'of' => self::readingRules()]]);
        $orm = App::orm();
        $wo = self::workOrder($workOrderId);
        self::assertMayRecord($wo, $req);

        $readings = $dto['readings'];
        $ids = array_column($readings, 'deviceId');
        if (count(array_unique($ids)) !== count($ids)) throw HttpException::badRequest('A device appears twice in the readings');
        $devices = $orm->monitoringDevice->findMany([
            'where' => ['id' => ['in' => $ids]],
            'select' => [
                'id' => true, 'code' => true, 'siteId' => true, 'type' => true, 'isActive' => true,
                'readings' => ['where' => ['workOrderId' => $workOrderId], 'select' => ['id' => true]],
            ],
        ]);
        $byId = [];
        foreach ($devices as $d) $byId[$d['id']] = $d;
        foreach ($readings as $r) {
            $d = $byId[$r['deviceId']] ?? null;
            if (!$d || $d['siteId'] !== $wo['visit']['siteId']) throw HttpException::badRequest('A device is not installed at this site');
            if (!$d['isActive'] && !$d['readings']) throw HttpException::badRequest("Device {$d['code']} is retired");
            $problem = self::readingProblem($d['type'], $r);
            if ($problem) throw HttpException::badRequest("{$d['code']}: $problem");
        }

        $now = Orm::now();
        $userId = $req->user['sub'];
        $orm->transaction(function (Orm $tx) use ($readings, $workOrderId, $now, $userId, $ids) {
            foreach ($readings as $r) {
                $activity = $r['activity'] ?? null;
                $data = [
                    'condition' => $r['condition'],
                    'activity' => $activity ?: null,
                    'pestTypeId' => $activity ? ($r['pestTypeId'] ?? null) : null,
                    'catchCount' => $r['catchCount'] ?? null,
                    'baitConsumedPct' => $r['baitConsumedPct'] ?? null,
                    'baitReplaced' => $r['baitReplaced'] ?? false,
                    'deviceReplaced' => $r['deviceReplaced'] ?? false,
                    'scanned' => $r['scanned'] ?? false,
                    'notes' => !empty($r['notes']) ? $r['notes'] : null,
                    'recordedById' => $userId,
                    'recordedAt' => $now,
                ];
                $tx->deviceReading->upsert([
                    'where' => ['workOrderId_deviceId' => ['workOrderId' => $workOrderId, 'deviceId' => $r['deviceId']]],
                    'create' => $data + ['workOrderId' => $workOrderId, 'deviceId' => $r['deviceId']],
                    'update' => $data,
                ]);
            }
            self::refreshSnapshots($tx, $ids);
        });
        return self::progress($workOrderId, $wo['visit']['siteId']);
    }

    private static function removeReading(Request $req): array
    {
        $workOrderId = self::uuid($req, 'workOrderId');
        $deviceId = self::uuid($req, 'deviceId');
        $orm = App::orm();
        $wo = self::workOrder($workOrderId);
        self::assertMayRecord($wo, $req);
        $reading = $orm->deviceReading->findUnique(['where' => ['workOrderId_deviceId' => ['workOrderId' => $workOrderId, 'deviceId' => $deviceId]], 'select' => ['id' => true]]);
        if (!$reading) throw HttpException::notFound('Reading not found');
        $orm->transaction(function (Orm $tx) use ($reading, $deviceId) {
            $tx->deviceReading->delete(['where' => ['id' => $reading['id']]]);
            self::refreshSnapshots($tx, [$deviceId]);
        });
        return self::progress($workOrderId, $wo['visit']['siteId']);
    }

    private static function progress(string $workOrderId, string $siteId): array
    {
        $orm = App::orm();
        return [
            'total' => $orm->monitoringDevice->count(['where' => ['siteId' => $siteId, 'OR' => [['isActive' => true], ['readings' => ['some' => ['workOrderId' => $workOrderId]]]]]]),
            'checked' => $orm->deviceReading->count(['where' => ['workOrderId' => $workOrderId]]),
        ];
    }

    /** Re-derives each device's latest-reading snapshot, in the same transaction as the write. */
    public static function refreshSnapshots(Orm $tx, array $deviceIds): void
    {
        foreach (array_unique($deviceIds) as $id) {
            $latest = $tx->deviceReading->findFirst(['where' => ['deviceId' => $id], 'orderBy' => ['recordedAt' => 'desc'], 'select' => ['recordedAt' => true, 'condition' => true, 'activity' => true]]);
            $tx->monitoringDevice->update(['where' => ['id' => $id], 'data' => [
                'lastReadingAt' => $latest['recordedAt'] ?? null,
                'lastCondition' => $latest['condition'] ?? null,
                'lastActivity' => $latest['activity'] ?? null,
            ]]);
        }
    }

    // --- report (device-activity.ts) -------------------------------------------------

    private static function pct(int|float $part, int|float $whole): int|float
    {
        return $whole ? ReportWindow::num(floor(($part / $whole) * 1000 + 0.5) / 10) : 0;
    }

    /** localeCompare for upper-case codes: _ sorts before - before . before digits and letters. */
    private static function codeCompare(string $a, string $b): int
    {
        $map = fn (string $s) => strtr($s, ['_' => "\x01", '-' => "\x02", '.' => "\x03"]);
        return strcmp($map($a), $map($b));
    }

    private static function activityReport(Request $req): array
    {
        $siteId = self::uuid($req, 'siteId');
        $orm = App::orm();
        $site = self::site($siteId);
        $from = $req->query['from'] ?? null;
        $to = $req->query['to'] ?? null;
        $end = Accounting::parse($to) ?? Orm::now();
        $start = Accounting::parse($from) ?? $end->modify('-90 days');
        // A bare date as "to" means the whole of that day.
        if ($to && preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)) $end = $end->setTimezone(Orm::utc())->setTime(23, 59, 59, 999000);

        $devices = $orm->monitoringDevice->findMany([
            'where' => ['siteId' => $siteId, 'OR' => [['isActive' => true], ['readings' => ['some' => ['recordedAt' => ['gte' => $start, 'lte' => $end]]]]]],
            'select' => ['id' => true, 'code' => true, 'type' => true, 'isActive' => true, 'area' => ['select' => ['id' => true, 'name' => true]]],
            'take' => self::MAX_DEVICES,
        ]);
        $readings = $orm->deviceReading->findMany([
            'where' => ['device' => ['siteId' => $siteId], 'recordedAt' => ['gte' => $start, 'lte' => $end]],
            'select' => [
                'deviceId' => true, 'condition' => true, 'activity' => true, 'catchCount' => true, 'baitConsumedPct' => true, 'baitReplaced' => true, 'recordedAt' => true,
                'workOrder' => ['select' => ['id' => true, 'reference' => true, 'visit' => ['select' => ['scheduledAt' => true]]]],
            ],
            'take' => 20000,
        ]);
        return ['site' => $site, 'window' => ['from' => $start, 'to' => $end]] + self::deviceActivity($devices, $readings);
    }

    private static function deviceActivity(array $devices, array $readings): array
    {
        $byDevice = [];
        foreach ($readings as $r) $byDevice[$r['deviceId']][] = $r;
        $count = fn (callable $pred) => count(array_filter($readings, $pred));
        $activeReadings = $count(fn ($r) => $r['activity'] !== null);

        $rows = [];
        foreach ($devices as $d) {
            $list = $byDevice[$d['id']] ?? [];
            $baits = array_values(array_filter($list, fn ($r) => $r['baitConsumedPct'] !== null));
            $last = null;
            $max = null;
            $catch = 0;
            foreach ($list as $r) {
                if ($last === null || $r['recordedAt'] > $last['recordedAt']) $last = $r;
                $max = self::maxSeverity($max, $r['activity']);
                $catch += $r['catchCount'] ?? 0;
            }
            $rows[] = [
                'id' => $d['id'], 'code' => $d['code'], 'type' => $d['type'], 'area' => $d['area']['name'] ?? null, 'isActive' => $d['isActive'],
                'readings' => count($list),
                'activeReadings' => count(array_filter($list, fn ($r) => $r['activity'] !== null)),
                'maxActivity' => $max,
                'lastReadingAt' => $last['recordedAt'] ?? null,
                'lastCondition' => $last['condition'] ?? null,
                'avgBaitConsumedPct' => $baits ? (int)floor(array_sum(array_map(fn ($r) => $r['baitConsumedPct'] ?? 0, $baits)) / count($baits) + 0.5) : null,
                'totalCatch' => $catch,
            ];
        }

        $group = function (callable $key) use ($devices, $byDevice): array {
            $map = [];
            foreach ($devices as $d) {
                $k = $key($d);
                $row = &$map['k:' . $k];
                $row ??= ['key' => $k, 'devices' => 0, 'readings' => 0, 'activeReadings' => 0];
                $list = $byDevice[$d['id']] ?? [];
                $row['devices']++;
                $row['readings'] += count($list);
                $row['activeReadings'] += count(array_filter($list, fn ($r) => $r['activity'] !== null));
                unset($row);
            }
            return array_values(array_map(fn ($v) => $v + ['activityRate' => self::pct($v['activeReadings'], $v['readings'])], $map));
        };

        $visits = [];
        foreach ($readings as $r) {
            $wid = $r['workOrder']['id'];
            $v = &$visits[$wid];
            $v ??= ['workOrderId' => $wid, 'reference' => $r['workOrder']['reference'], 'date' => $r['workOrder']['visit']['scheduledAt'], 'checked' => 0, 'active' => 0];
            $v['checked']++;
            if ($r['activity'] !== null) $v['active']++;
            unset($v);
        }
        $visits = array_values($visits);
        usort($visits, fn ($a, $b) => $a['date'] <=> $b['date']);
        usort($rows, fn ($a, $b) => self::codeCompare($a['code'], $b['code']));

        return [
            'totals' => [
                'devices' => count(array_filter($devices, fn ($d) => $d['isActive'])),
                'checked' => count($byDevice),
                'readings' => count($readings),
                'activeReadings' => $activeReadings,
                'activityRate' => self::pct($activeReadings, count($readings)),
                'missing' => $count(fn ($r) => $r['condition'] === 'MISSING'),
                'damaged' => $count(fn ($r) => $r['condition'] === 'DAMAGED'),
                'inaccessible' => $count(fn ($r) => $r['condition'] === 'INACCESSIBLE'),
                'baitReplaced' => $count(fn ($r) => $r['baitReplaced']),
            ],
            'byType' => $group(fn ($d) => $d['type']),
            'byArea' => $group(fn ($d) => $d['area']['name'] ?? ''),
            'devices' => $rows,
            'visits' => array_map(fn ($v) => $v + ['activityRate' => self::pct($v['active'], $v['checked'])], $visits),
        ];
    }

    // --- routes ---------------------------------------------------------------------------

    public static function register(Router $r): void
    {
        $r->get('/sites/:siteId/devices', fn (Request $req) => self::listDevices($req), [
            'perm' => ['devices.read'], 'query' => ['active' => 'opt|any', 'type' => 'opt|any', 'areaId' => 'opt|any', 'q' => 'opt|any'],
        ]);
        $r->post('/sites/:siteId/devices', fn (Request $req) => self::createDevice($req), ['perm' => ['devices.manage']]);
        $r->post('/sites/:siteId/devices/bulk', fn (Request $req) => self::bulkCreate($req), ['perm' => ['devices.manage']]);
        // The QR label sheet is a PDF, which this host cannot draw: with ?format=json the route returns the
        // site and the devices to label (what the Node service feeds its renderer) and the web app draws it.
        $r->post('/sites/:siteId/devices/labels', fn (Request $req) => self::labels($req), ['perm' => ['devices.manage'], 'rate' => [20, 60]]);
        $r->patch('/sites/:siteId/devices/:deviceId', fn (Request $req) => self::updateDevice($req), ['perm' => ['devices.manage']]);
        $r->put('/sites/:siteId/devices/:deviceId/location', fn (Request $req) => self::setLocation($req), ['perm' => ['devices.place']]);
        $r->delete('/sites/:siteId/devices/:deviceId/location', fn (Request $req) => self::clearLocation($req), ['perm' => ['devices.manage']]);
        $r->delete('/sites/:siteId/devices/:deviceId', fn (Request $req) => self::removeDevice($req), ['perm' => ['devices.manage']]);
        $r->get('/sites/:siteId/devices/:deviceId/readings', fn (Request $req) => self::history($req), ['perm' => ['devices.read'], 'query' => ['take' => 'opt|any']]);

        $r->get('/work-orders/:workOrderId/device-readings', fn (Request $req) => self::round($req), ['perm' => ['devices.read']]);
        $r->put('/work-orders/:workOrderId/device-readings', fn (Request $req) => self::saveReadings($req), ['perm' => ['devices.recordReadings']]);
        $r->delete('/work-orders/:workOrderId/device-readings/:deviceId', fn (Request $req) => self::removeReading($req), ['perm' => ['devices.recordReadings']]);
        $r->get('/reports/device-activity/:siteId', fn (Request $req) => self::activityReport($req), ['perm' => ['reports.deviceActivity'], 'query' => ['from' => 'opt|any', 'to' => 'opt|any']]);
    }
}
