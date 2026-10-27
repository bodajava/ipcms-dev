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

final class ContractsModule
{
    /** Days between consecutive visits per frequency; CUSTOM and ONE_TIME cannot be generated. */
    private const INTERVAL_DAYS = ['WEEKLY' => 7, 'MONTHLY' => 30, 'QUARTERLY' => 91, 'SEMI_ANNUAL' => 182, 'ANNUAL' => 365];

    private static function findOne(string $id): array
    {
        $contract = App::orm()->contract->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'customer' => true, 'site' => true, 'quote' => true,
                'services' => ['include' => ['serviceType' => true]],
                'visits' => ['orderBy' => ['scheduledAt' => 'asc']],
                'invoices' => true,
            ],
        ]);
        return $contract ?? throw HttpException::notFound('Contract not found');
    }

    /** Turns the contract's frequency into concrete scheduled visits (§7 -> §8), skipping dates that already have one. */
    private static function generateSchedule(string $id, array $dto): array
    {
        $contract = self::findOne($id);
        if ($contract['status'] !== 'ACTIVE') throw HttpException::badRequest('Only an active contract can be scheduled');
        $interval = self::INTERVAL_DAYS[$contract['frequency']] ?? null;
        if (!$interval) throw HttpException::badRequest("{$contract['frequency']} contracts are scheduled by hand, not generated");

        $start = !empty($dto['from']) ? Clock::parse($dto['from']) : $contract['startDate'];
        $end = $contract['endDate'];
        $existing = [];
        foreach ($contract['visits'] as $v) $existing[Clock::isoDate($v['scheduledAt'])] = true;

        $dates = [];
        for ($d = \DateTimeImmutable::createFromInterface($start); $d <= $end; $d = Clock::addDays($d, $interval)) {
            for ($n = 0; $n < $contract['visitsPerPeriod']; $n++) {
                $date = Clock::addDays($d, $n);
                if ($date > $end) break;
                if (!isset($existing[Clock::isoDate($date)])) $dates[] = $date;
            }
        }
        if (!$dates) return ['created' => 0, 'visits' => []];

        $serviceTypeId = $contract['services'][0]['serviceTypeId'] ?? null;
        $visits = [];
        foreach ($dates as $scheduledAt) {
            $visits[] = App::reference()->withReference('visit', fn (string $reference) => App::orm()->visit->create(['data' => array_filter([
                'reference' => $reference, 'contractId' => $contract['id'], 'siteId' => $contract['siteId'], 'serviceTypeId' => $serviceTypeId,
                'teamId' => $dto['teamId'] ?? null, 'technicianId' => $dto['technicianId'] ?? null, 'kind' => 'ROUTINE', 'scheduledAt' => $scheduledAt,
            ], fn ($v) => $v !== null)]));
        }
        return ['created' => count($visits), 'visits' => $visits];
    }

    /** Renewal creates a new contract and links back; the manual (§21) wants the full history kept. */
    private static function renew(string $id, array $dto): array
    {
        $contract = self::findOne($id);
        return App::reference()->withReference('contract', fn (string $reference) => App::orm()->transaction(function (Orm $tx) use ($id, $contract, $dto, $reference) {
            $tx->contract->update(['where' => ['id' => $id], 'data' => ['status' => 'RENEWED']]);
            return $tx->contract->create([
                'data' => [
                    'reference' => $reference, 'customerId' => $contract['customerId'], 'siteId' => $contract['siteId'], 'quoteId' => $contract['quoteId'],
                    'status' => 'ACTIVE', 'frequency' => $dto['frequency'] ?? $contract['frequency'], 'startDate' => $dto['startDate'], 'endDate' => $dto['endDate'],
                    'visitsPerPeriod' => $dto['visitsPerPeriod'] ?? $contract['visitsPerPeriod'], 'value' => $contract['value'], 'scope' => $contract['scope'],
                    'terms' => $contract['terms'], 'renewedFromId' => $contract['id'],
                    'services' => ['create' => array_map(fn ($s) => ['serviceTypeId' => $s['serviceTypeId']], $contract['services'])],
                ],
                'include' => ['services' => ['include' => ['serviceType' => true]]],
            ]);
        }));
    }

    public static function register(Router $r): void
    {
        $r->get('/contracts', function (Request $req) {
            $p = Page::from($req->query);
            $q = $req->query;
            $where = (!empty($q['status']) ? ['status' => $q['status']] : []);
            if (!empty($q['expiringInDays'])) {
                $days = (int)$q['expiringInDays'];
                $where['status'] = 'ACTIVE';
                $where['endDate'] = ['gte' => Orm::now(), 'lte' => Orm::now()->modify("+$days days")];
            }
            $orm = App::orm();
            $items = $orm->contract->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['endDate' => 'asc'],
                'include' => [
                    'customer' => ['select' => ['id' => true, 'name' => true]],
                    'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
                    'quote' => ['select' => ['id' => true, 'reference' => true]],
                    '_count' => ['select' => ['visits' => true, 'signatures' => ['where' => ['voidedAt' => null]]]],
                ],
            ]);
            return $p->envelope($items, $orm->contract->count(['where' => $where]));
        }, ['perm' => ['contracts.read'], 'query' => Page::RULES + ['status' => 'opt|string', 'expiringInDays' => 'opt|string']]);

        $r->get('/contracts/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['contracts.read']]);

        $r->post('/contracts/:id/generate-schedule', fn (Request $req) => self::generateSchedule($req->param('id'), $req->body), [
            'perm' => ['contracts.generateSchedule'], 'body' => ['from' => 'opt|date', 'teamId' => 'opt|uuid', 'technicianId' => 'opt|uuid'],
        ]);

        $r->post('/contracts/:id/renew', fn (Request $req) => self::renew($req->param('id'), $req->body), [
            'perm' => ['contracts.write'],
            'body' => ['startDate' => 'req|date', 'endDate' => 'req|date', 'frequency' => 'opt|enum:ContractFrequency', 'visitsPerPeriod' => 'opt|int|min:1'],
        ]);

        $r->patch('/contracts/:id/status/:status', function (Request $req) {
            self::findOne($req->param('id'));
            if (!in_array($req->param('status'), (require dirname(__DIR__) . '/Generated/schema.php')['enums']['ContractStatus'], true)) {
                throw HttpException::badRequest('Invalid contract status');
            }
            return App::orm()->contract->update(['where' => ['id' => $req->param('id')], 'data' => ['status' => $req->param('status')]]);
        }, ['perm' => ['contracts.write']]);
    }
}
