<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Dec;
use Ipcms\Support\LeadRules;
use Ipcms\Support\Page;
use Ipcms\Support\PdfJson;

/** Quotes (§6): priced, sent, then accepted into a contract or rejected; every transition is a QuoteEvent. */
final class QuotesModule
{
    private const OPEN = ['DRAFT', 'SENT'];
    private const DAY = 86400.0;

    private static function listInclude(): array
    {
        return [
            'customer' => ['select' => ['id' => true, 'name' => true, 'code' => true]],
            'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
            'createdBy' => ['select' => ['id' => true, 'fullName' => true]],
            'contracts' => ['select' => ['id' => true, 'reference' => true, 'status' => true]],
            'lead' => ['select' => ['id' => true, 'reference' => true, 'contactName' => true]],
            '_count' => ['select' => ['lines' => true]],
        ];
    }

    private static function detailInclude(): array
    {
        return [
            'lead' => ['select' => ['id' => true, 'reference' => true, 'contactName' => true]],
            'customer' => ['select' => [
                'id' => true, 'code' => true, 'name' => true, 'type' => true, 'taxNumber' => true,
                'contacts' => ['orderBy' => [['isPrimary' => 'desc'], ['name' => 'asc']], 'take' => 3],
            ]],
            'site' => ['select' => ['id' => true, 'name' => true, 'address' => true, 'city' => true, 'facilityType' => true]],
            'inspection' => ['select' => [
                'id' => true, 'reference' => true, 'scheduledAt' => true, 'completedAt' => true, 'overallSeverity' => true,
                'site' => ['select' => ['id' => true, 'name' => true]],
            ]],
            'lines' => [
                'orderBy' => [['sortOrder' => 'asc'], ['id' => 'asc']],
                'include' => ['serviceType' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true, 'kind' => true]]],
            ],
            'contracts' => [
                'orderBy' => ['createdAt' => 'asc'],
                'select' => [
                    'id' => true, 'reference' => true, 'status' => true, 'frequency' => true, 'startDate' => true, 'endDate' => true, 'value' => true,
                    'customer' => ['select' => ['id' => true, 'name' => true]],
                    'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
                    '_count' => ['select' => ['visits' => true]],
                ],
            ],
            'createdBy' => ['select' => ['id' => true, 'fullName' => true]],
            'events' => ['orderBy' => ['createdAt' => 'asc'], 'include' => ['actor' => ['select' => ['id' => true, 'fullName' => true]]]],
        ];
    }

    private static function secs(\DateTimeInterface $d): float
    {
        return (float)$d->format('U.u');
    }

    /** @return array{isExpired:bool,daysToExpiry:?int} */
    private static function expiryFacts(array $q, \DateTimeImmutable $now): array
    {
        $vu = $q['validUntil'];
        return [
            'isExpired' => $q['status'] === 'EXPIRED' || (in_array($q['status'], self::OPEN, true) && $vu !== null && $vu < $now),
            'daysToExpiry' => $vu ? (int)ceil((self::secs($vu) - self::secs($now)) / self::DAY) : null,
        ];
    }

    /**
     * Flips every open quote past its validity to EXPIRED and records it (500 at a time); never
     * throws into a read. bin/cron.php passes $throw so a failed sweep shows up in its report.
     */
    public static function expireStale(bool $throw = false): int
    {
        try {
            $now = Orm::now();
            $orm = App::orm();
            $stale = $orm->quote->findMany(['where' => ['status' => ['in' => self::OPEN], 'validUntil' => ['lt' => $now]], 'select' => ['id' => true], 'take' => 500]);
            if (!$stale) return 0;
            $ids = array_column($stale, 'id');
            $orm->transaction(function (Orm $tx) use ($ids, $now) {
                $updated = $tx->quote->updateMany([
                    'where' => ['id' => ['in' => $ids], 'status' => ['in' => self::OPEN], 'validUntil' => ['lt' => $now]],
                    'data' => ['status' => 'EXPIRED'],
                ]);
                if ($updated['count'] > 0) {
                    $flipped = $tx->quote->findMany([
                        'where' => ['id' => ['in' => $ids], 'status' => 'EXPIRED'],
                        'select' => ['id' => true, 'events' => ['where' => ['kind' => 'EXPIRED'], 'select' => ['id' => true]]],
                    ]);
                    $data = [];
                    foreach ($flipped as $q) {
                        if (!$q['events']) $data[] = ['quoteId' => $q['id'], 'kind' => 'EXPIRED', 'toStatus' => 'EXPIRED', 'actorId' => null, 'createdAt' => $now];
                    }
                    if ($data) $tx->quoteEvent->createMany(['data' => $data]);
                }
            });
            return count($ids);
        } catch (\Throwable $e) {
            if ($throw) throw $e;
            error_log('Quote expiry sweep failed: ' . $e->getMessage());
            return 0;
        }
    }

    /**
     * Rounds every line half-up to 2dp, takes the header discount off, then charges tax once (see quote-pricing.ts).
     *
     * @param list<array<string,mixed>> $lines
     */
    public static function priceQuote(array $lines, null|string|int|float $taxRate = 0, null|string|int|float $discountAmount = 0): array
    {
        $gross = '0';
        $net = '0';
        $priced = [];
        foreach ($lines as $line) {
            $quantity = Dec::norm($line['quantity'] ?? 1);
            $unitPrice = Dec::norm($line['unitPrice'] ?? 0);
            $discountRate = Dec::norm($line['discountRate'] ?? 0);
            if (Dec::lt($discountRate, 0) || Dec::gt($discountRate, 100)) throw HttpException::badRequest('A line discount must be between 0 and 100%');
            $lineGross = Dec::round(Dec::mul($quantity, $unitPrice));
            $lineTotal = Dec::round(Dec::div(Dec::mul(Dec::mul($quantity, $unitPrice), Dec::sub(100, $discountRate)), 100));
            $gross = Dec::add($gross, $lineGross);
            $net = Dec::add($net, $lineTotal);
            $priced[] = compact('quantity', 'unitPrice', 'discountRate', 'lineTotal');
        }
        $discountAmount = Dec::round(Dec::norm($discountAmount));
        if (Dec::lt($discountAmount, 0)) throw HttpException::badRequest('A discount cannot be negative');
        if (Dec::gt($discountAmount, $net)) throw HttpException::badRequest('The extra discount is larger than the quote after line discounts');
        $taxRate = Dec::norm($taxRate);
        $discountTotal = Dec::add(Dec::sub($gross, $net), $discountAmount);
        $subtotal = Dec::sub($gross, $discountTotal);
        $taxTotal = Dec::round(Dec::div(Dec::mul($subtotal, $taxRate), 100));
        return [
            'lines' => $priced, 'subtotal' => $subtotal, 'discountAmount' => $discountAmount, 'discountTotal' => $discountTotal,
            'taxRate' => $taxRate, 'taxTotal' => $taxTotal, 'total' => Dec::add($subtotal, $taxTotal),
        ];
    }

    private static function money(array $p): array
    {
        return array_intersect_key($p, array_flip(['subtotal', 'discountAmount', 'discountTotal', 'taxRate', 'taxTotal', 'total']));
    }

    private static function linesData(array $lines, array $priced): array
    {
        $out = [];
        foreach ($lines as $i => $line) {
            $desc = isset($line['description']) ? trim($line['description']) : '';
            $out[] = [
                'sortOrder' => $i,
                'serviceTypeId' => $line['serviceTypeId'],
                'description' => $desc !== '' ? $desc : null,
                'areaSqm' => isset($line['areaSqm']) ? Dec::norm($line['areaSqm']) : null,
                'quantity' => $priced['lines'][$i]['quantity'],
                'unitPrice' => $priced['lines'][$i]['unitPrice'],
                'discountRate' => $priced['lines'][$i]['discountRate'],
                'lineTotal' => $priced['lines'][$i]['lineTotal'],
            ];
        }
        return $out;
    }

    private static function event(Orm $tx, string $quoteId, string $kind, ?string $actorId, ?string $toStatus = null, ?string $note = null): array
    {
        return $tx->quoteEvent->create(['data' => ['quoteId' => $quoteId, 'kind' => $kind, 'actorId' => $actorId, 'toStatus' => $toStatus, 'note' => $note]]);
    }

    private static function load(string $id): array
    {
        $q = App::orm()->quote->findUnique(['where' => ['id' => $id], 'include' => ['lines' => ['orderBy' => [['sortOrder' => 'asc'], ['id' => 'asc']]]]]);
        return $q ?? throw HttpException::notFound('Quote not found');
    }

    private static function assertBelongs(string $customerId, ?string $siteId, ?string $inspectionId): ?string
    {
        $orm = App::orm();
        $customer = $orm->customer->findUnique(['where' => ['id' => $customerId], 'select' => ['id' => true]]);
        $site = $siteId ? $orm->site->findUnique(['where' => ['id' => $siteId], 'select' => ['customerId' => true]]) : null;
        $inspection = $inspectionId ? $orm->inspection->findUnique(['where' => ['id' => $inspectionId], 'select' => ['customerId' => true, 'siteId' => true]]) : null;
        if (!$customer) throw HttpException::notFound('Customer not found');
        if ($siteId) {
            if (!$site) throw HttpException::notFound('Site not found');
            if ($site['customerId'] !== $customerId) throw HttpException::badRequest('That site belongs to a different customer');
        }
        if ($inspectionId) {
            if (!$inspection) throw HttpException::notFound('Inspection not found');
            if ($inspection['customerId'] !== $customerId) throw HttpException::badRequest('That inspection belongs to a different customer');
        }
        return $inspection['siteId'] ?? null;
    }

    private static function assertLead(string $leadId, string $customerId): void
    {
        $lead = App::orm()->lead->findUnique(['where' => ['id' => $leadId]]);
        if (!$lead) throw HttpException::notFound('Lead not found');
        if ($lead['customerId'] !== $customerId) throw HttpException::badRequest('That lead is not this customer; convert the lead first');
        if (in_array($lead['status'], ['WON', 'LOST'], true)) throw HttpException::badRequest('The lead is ' . strtolower($lead['status']) . '; reopen it before quoting');
    }

    private static function findAll(array $q): array
    {
        self::expireStale();
        $now = Orm::now();
        $p = Page::from($q);
        $and = [];
        foreach (['status', 'customerId', 'siteId'] as $k) if (!empty($q[$k])) $and[] = [$k => $q[$k]];
        $created = [];
        if (!empty($q['from'])) $created['gte'] = $q['from'];
        if (!empty($q['to'])) $created['lte'] = $q['to'];
        if ($created) $and[] = ['createdAt' => $created];
        if (!empty($q['expiringInDays'])) {
            $and[] = ['status' => ['in' => self::OPEN], 'validUntil' => ['gte' => $now, 'lte' => $now->modify('+' . (int)$q['expiringInDays'] . ' days')]];
        }
        $term = isset($q['q']) ? trim((string)$q['q']) : '';
        if ($term !== '') {
            $and[] = ['OR' => [
                ['reference' => ['contains' => $term]], ['title' => ['contains' => $term]],
                ['customer' => ['name' => ['contains' => $term]]], ['customer' => ['code' => ['contains' => $term]]],
            ]];
        }
        $where = $and ? ['AND' => $and] : [];
        $orm = App::orm();
        $items = $orm->quote->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize,
            'orderBy' => [[($q['sort'] ?? 'createdAt') => ($q['dir'] ?? 'desc')], ['id' => 'asc']],
            'include' => self::listInclude(),
        ]);
        $items = array_map(fn ($row) => $row + self::expiryFacts($row, $now), $items);
        return $p->envelope($items, $orm->quote->count(['where' => $where]));
    }

    private static function stats(): array
    {
        self::expireStale();
        $orm = App::orm();
        $now = Orm::now();
        $since = $now->modify('-90 days');
        $byStatusRows = $orm->quote->groupBy(['by' => ['status'], '_count' => ['_all' => true]]);
        $open = $orm->quote->aggregate(['where' => ['status' => ['in' => self::OPEN]], '_sum' => ['total' => true]]);
        $accepted90 = $orm->quote->aggregate(['where' => ['status' => 'ACCEPTED', 'acceptedAt' => ['gte' => $since]], '_sum' => ['total' => true], '_count' => ['_all' => true]]);
        $decided90 = $orm->quote->count(['where' => ['OR' => [
            ['status' => 'ACCEPTED', 'acceptedAt' => ['gte' => $since]],
            ['status' => 'REJECTED', 'rejectedAt' => ['gte' => $since]],
            ['status' => 'EXPIRED', 'validUntil' => ['gte' => $since]],
        ]]]);
        $expiringSoon = $orm->quote->count(['where' => ['status' => ['in' => self::OPEN], 'validUntil' => ['gte' => $now, 'lte' => $now->modify('+7 days')]]]);
        $byStatus = array_fill_keys((require dirname(__DIR__) . '/Generated/schema.php')['enums']['QuoteStatus'], 0);
        foreach ($byStatusRows as $row) $byStatus[$row['status']] = $row['_count']['_all'] ?? $row['_count'];
        $won = $accepted90['_count']['_all'];
        return [
            'byStatus' => $byStatus,
            'openValue' => $open['_sum']['total'] ?? '0',
            'acceptedValue90d' => $accepted90['_sum']['total'] ?? '0',
            'conversionRate90d' => $decided90 ? round($won / $decided90 * 1000) / 10 : null,
            'expiringSoon' => $expiringSoon,
        ];
    }

    private static function findOne(string $id): array
    {
        self::expireStale();
        $orm = App::orm();
        $quote = $orm->quote->findUnique(['where' => ['id' => $id], 'include' => self::detailInclude()]);
        if (!$quote) throw HttpException::notFound('Quote not found');
        $revisedFrom = $quote['revisedFromId']
            ? $orm->quote->findUnique(['where' => ['id' => $quote['revisedFromId']], 'select' => ['id' => true, 'reference' => true, 'status' => true]])
            : null;
        $revisions = $orm->quote->findMany(['where' => ['revisedFromId' => $id], 'orderBy' => ['createdAt' => 'asc'], 'select' => ['id' => true, 'reference' => true, 'status' => true, 'createdAt' => true]]);
        $contact = $quote['customer']['contacts'][0] ?? null;
        return $quote + self::expiryFacts($quote, Orm::now()) + [
            'gross' => Dec::add($quote['subtotal'], $quote['discountTotal']),
            'lineDiscounts' => Dec::sub($quote['discountTotal'], $quote['discountAmount']),
            'revisedFrom' => $revisedFrom,
            'revisions' => $revisions,
            'defaultSigner' => $contact ? ['name' => $contact['name'], 'title' => $contact['role']] : null,
            'signatures' => App::signatures()->forSubject('QUOTE', $id),
        ];
    }

    private static function create(array $dto, array $user): array
    {
        $lines = $dto['lines'] ?? [];
        if (!$lines) throw HttpException::badRequest('A quote needs at least one line');
        $siteId = $dto['siteId'] ?? null;
        $inspectionId = $dto['inspectionId'] ?? null;
        $leadId = $dto['leadId'] ?? null;
        if ($leadId) self::assertLead($leadId, $dto['customerId']);
        $inspectionSiteId = self::assertBelongs($dto['customerId'], $siteId, $inspectionId);
        $priced = self::priceQuote($lines, $dto['taxRate'] ?? 0, $dto['discountAmount'] ?? 0);
        $rest = array_intersect_key($dto, array_flip(['customerId', 'title', 'terms', 'notes']));

        return App::reference()->withReference('quote', fn (string $reference) => App::orm()->transaction(function (Orm $tx) use ($rest, $reference, $siteId, $inspectionSiteId, $inspectionId, $leadId, $user, $dto, $priced, $lines) {
            $quote = $tx->quote->create([
                'data' => $rest + [
                    'reference' => $reference, 'siteId' => $siteId ?? $inspectionSiteId, 'inspectionId' => $inspectionId, 'leadId' => $leadId,
                    'createdById' => $user['sub'], 'validUntil' => !empty($dto['validUntil']) ? $dto['validUntil'] : null,
                ] + self::money($priced) + ['lines' => ['create' => self::linesData($lines, $priced)]],
                'include' => ['lines' => ['include' => ['serviceType' => true]], 'customer' => true],
            ]);
            self::event($tx, $quote['id'], 'CREATED', $user['sub'], 'DRAFT');
            if ($leadId) LeadRules::advanceLead($tx, $leadId, 'QUOTED', $user['sub'], "Quote $reference");
            return $quote;
        }));
    }

    private static function update(string $id, array $dto, array $user): array
    {
        $quote = self::load($id);
        if ($quote['status'] !== 'DRAFT') throw HttpException::badRequest('Only a draft quote can be edited; revise it instead');
        $siteId = array_key_exists('siteId', $dto) ? $dto['siteId'] : $quote['siteId'];
        $inspectionId = array_key_exists('inspectionId', $dto) ? $dto['inspectionId'] : $quote['inspectionId'];
        self::assertBelongs($quote['customerId'], $siteId, $inspectionId);

        $lines = $dto['lines'] ?? array_map(fn ($l) => [
            'serviceTypeId' => $l['serviceTypeId'], 'description' => $l['description'], 'areaSqm' => $l['areaSqm'],
            'quantity' => $l['quantity'], 'unitPrice' => $l['unitPrice'], 'discountRate' => $l['discountRate'],
        ], $quote['lines']);
        if (!$lines) throw HttpException::badRequest('A quote needs at least one line');
        $priced = self::priceQuote($lines, $dto['taxRate'] ?? $quote['taxRate'], $dto['discountAmount'] ?? $quote['discountAmount']);

        return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user, $siteId, $inspectionId, $lines, $priced) {
            $tx->quoteLine->deleteMany(['where' => ['quoteId' => $id]]);
            $data = ['siteId' => $siteId, 'inspectionId' => $inspectionId];
            foreach (['title', 'terms', 'notes'] as $k) if (array_key_exists($k, $dto)) $data[$k] = $dto[$k] ?: null;
            if (array_key_exists('validUntil', $dto)) $data['validUntil'] = $dto['validUntil'] ?: null;
            $updated = $tx->quote->update([
                'where' => ['id' => $id],
                'data' => $data + self::money($priced) + ['lines' => ['create' => self::linesData($lines, $priced)]],
            ]);
            self::event($tx, $id, 'UPDATED', $user['sub']);
            return $updated;
        });
    }

    private static function send(string $id, array $user): array
    {
        self::expireStale();
        $quote = self::load($id);
        if ($quote['status'] !== 'DRAFT') throw HttpException::badRequest("Only a draft quote can be sent (this one is {$quote['status']})");
        if ($quote['validUntil'] && $quote['validUntil'] < Orm::now()) throw HttpException::badRequest('This quote’s validity has already ended; extend it before sending');
        return App::orm()->transaction(function (Orm $tx) use ($id, $user) {
            $u = $tx->quote->update(['where' => ['id' => $id], 'data' => ['status' => 'SENT', 'sentAt' => Orm::now()]]);
            self::event($tx, $id, 'SENT', $user['sub'], 'SENT');
            return $u;
        });
    }

    private static function reject(string $id, array $dto, array $user): array
    {
        $quote = self::load($id);
        if (!in_array($quote['status'], self::OPEN, true)) throw HttpException::badRequest("Only a draft or sent quote can be rejected (this one is {$quote['status']})");
        $reason = isset($dto['reason']) && trim($dto['reason']) !== '' ? trim($dto['reason']) : null;
        return App::orm()->transaction(function (Orm $tx) use ($id, $user, $reason) {
            $u = $tx->quote->update(['where' => ['id' => $id], 'data' => ['status' => 'REJECTED', 'rejectedAt' => Orm::now(), 'rejectedReason' => $reason]]);
            self::event($tx, $id, 'REJECTED', $user['sub'], 'REJECTED', $reason);
            return $u;
        });
    }

    /** Accept → contract, in one transaction. */
    private static function accept(string $id, array $dto, array $user): array
    {
        self::expireStale();
        $quote = self::load($id);
        if ($quote['status'] === 'ACCEPTED') throw HttpException::badRequest('This quote has already been accepted');
        if (!in_array($quote['status'], self::OPEN, true)) throw HttpException::badRequest('A ' . strtolower($quote['status']) . ' quote cannot be accepted');
        if ($quote['validUntil'] && $quote['validUntil'] < Orm::now()) throw HttpException::badRequest('This quote’s validity has ended; revise it to re-offer the price');

        $siteId = $dto['siteId'] ?? $quote['siteId'];
        if (!$siteId) throw HttpException::badRequest('Choose the site the contract covers');
        $site = App::orm()->site->findUnique(['where' => ['id' => $siteId]]);
        if (!$site) throw HttpException::notFound('Site not found');
        if ($site['customerId'] !== $quote['customerId']) throw HttpException::badRequest('That site belongs to a different customer');

        $serviceTypeIds = array_values(array_unique(array_column($quote['lines'], 'serviceTypeId')));
        $scope = isset($dto['scope']) && trim($dto['scope']) !== '' ? trim($dto['scope']) : null;
        if ($scope === null) {
            $descs = array_filter(array_map(fn ($l) => trim((string)$l['description']), $quote['lines']), fn ($d) => $d !== '');
            $scope = $descs ? implode("\n", $descs) : null;
        }

        return App::reference()->withReference('contract', fn (string $reference) => App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user, $quote, $siteId, $serviceTypeIds, $scope, $reference) {
            $flipped = $tx->quote->updateMany([
                'where' => ['id' => $id, 'status' => ['in' => self::OPEN]],
                'data' => ['status' => 'ACCEPTED', 'acceptedAt' => Orm::now()] + ($quote['siteId'] ? [] : ['siteId' => $siteId]),
            ]);
            if ($flipped['count'] === 0) throw HttpException::badRequest('This quote is no longer open');
            $contract = $tx->contract->create([
                'data' => [
                    'reference' => $reference, 'customerId' => $quote['customerId'], 'siteId' => $siteId, 'quoteId' => $quote['id'], 'status' => 'ACTIVE',
                    'frequency' => $dto['frequency'], 'startDate' => $dto['startDate'], 'endDate' => $dto['endDate'],
                    'visitsPerPeriod' => $dto['visitsPerPeriod'] ?? 1, 'value' => $quote['total'], 'scope' => $scope, 'terms' => $quote['terms'],
                    'services' => ['create' => array_map(fn ($sid) => ['serviceTypeId' => $sid], $serviceTypeIds)],
                ],
                'include' => ['services' => ['include' => ['serviceType' => true]], 'customer' => true, 'site' => true],
            ]);
            self::event($tx, $id, 'ACCEPTED', $user['sub'], 'ACCEPTED', $contract['reference']);
            if ($quote['leadId']) {
                LeadRules::advanceLead($tx, $quote['leadId'], 'WON', $user['sub'], "Quote {$quote['reference']} accepted → contract {$contract['reference']}");
            }
            return $contract;
        }));
    }

    /** A new draft cut from a sent, rejected or expired quote, linked back through revisedFromId. */
    private static function revise(string $id, array $user): array
    {
        self::expireStale();
        $quote = self::load($id);
        if (!in_array($quote['status'], ['SENT', 'REJECTED', 'EXPIRED'], true)) {
            throw HttpException::badRequest("Only a sent, rejected or expired quote can be revised (this one is {$quote['status']})");
        }
        return App::reference()->withReference('quote', fn (string $reference) => App::orm()->transaction(function (Orm $tx) use ($quote, $user, $reference) {
            $created = $tx->quote->create(['data' => [
                'reference' => $reference, 'customerId' => $quote['customerId'], 'siteId' => $quote['siteId'], 'inspectionId' => $quote['inspectionId'],
                'title' => $quote['title'], 'terms' => $quote['terms'], 'notes' => $quote['notes'], 'subtotal' => $quote['subtotal'],
                'discountAmount' => $quote['discountAmount'], 'discountTotal' => $quote['discountTotal'], 'taxRate' => $quote['taxRate'],
                'taxTotal' => $quote['taxTotal'], 'total' => $quote['total'], 'validUntil' => null, 'revisedFromId' => $quote['id'],
                'leadId' => $quote['leadId'], 'createdById' => $user['sub'],
                'lines' => ['create' => array_map(fn ($l, $i) => [
                    'sortOrder' => $i, 'serviceTypeId' => $l['serviceTypeId'], 'description' => $l['description'], 'areaSqm' => $l['areaSqm'],
                    'quantity' => $l['quantity'], 'unitPrice' => $l['unitPrice'], 'discountRate' => $l['discountRate'], 'lineTotal' => $l['lineTotal'],
                ], $quote['lines'], array_keys($quote['lines']))],
            ]]);
            self::event($tx, $created['id'], 'CREATED', $user['sub'], 'DRAFT', $quote['reference']);
            self::event($tx, $quote['id'], 'REVISED', $user['sub'], null, $created['reference']);
            return $created;
        }));
    }

    public static function register(Router $r): void
    {
        $line = [
            'serviceTypeId' => 'req|uuid', 'unitPrice' => 'req|num|min:0', 'quantity' => 'opt|num|min:0', 'areaSqm' => 'opt|num|min:0',
            'discountRate' => 'opt|num|min:0|max:100', 'description' => 'opt|string|max:2000',
        ];
        $linesRule = ['req|arr|min:1|max:100', 'of' => $line];
        $shared = [
            'siteId' => 'opt|uuid', 'inspectionId' => 'opt|uuid', 'title' => 'opt|string|max:200', 'validUntil' => 'opt|date',
            'taxRate' => 'opt|num|min:0|max:100', 'discountAmount' => 'opt|num|min:0', 'terms' => 'opt|string|max:10000', 'notes' => 'opt|string|max:5000',
        ];
        $sorts = 'createdAt,validUntil,total';

        $r->get('/quotes', fn (Request $req) => self::findAll($req->query), ['perm' => ['quotes.read'], 'query' => Page::RULES + [
            'status' => 'opt|enum:QuoteStatus', 'customerId' => 'opt|uuid', 'siteId' => 'opt|uuid', 'from' => 'opt|date', 'to' => 'opt|date',
            'expiringInDays' => 'opt|int|min:1|max:365', 'sort' => "opt|in:$sorts", 'dir' => 'opt|in:asc,desc',
        ]]);
        $r->get('/quotes/stats', fn () => self::stats(), ['perm' => ['quotes.read']]);
        $r->get('/quotes/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['quotes.read']]);
        // No PDF engine on this host: with ?format=json the route returns what the Node service feeds its
        // renderer (the quote, the letterhead, who is printing, the signatures), and the web app draws it.
        $r->get('/quotes/:id/pdf', function (Request $req) {
            if (!PdfJson::wants($req)) throw PdfJson::unavailable();
            $quote = self::findOne($req->param('id'));
            unset($quote['signatures']); // the images travel once, in the envelope's own `signatures`
            return PdfJson::source('quote', PdfJson::locale($req->query['locale'] ?? null), $quote, [
                'generatedBy' => PdfJson::generatedBy($req),
                'signatures' => PdfJson::signatures(App::signatures()->forPdf('QUOTE', $req->param('id'), $req->user)),
            ]);
        }, ['perm' => ['quotes.read'], 'rate' => [30, 60], 'query' => ['locale' => 'opt|in:ar,en', 'format' => 'opt|in:json']]);

        $r->post('/quotes', fn (Request $req) => self::create($req->body, $req->user), [
            'perm' => ['quotes.write'], 'body' => ['customerId' => 'req|uuid', 'leadId' => 'opt|uuid', 'lines' => $linesRule] + $shared,
        ]);
        $r->patch('/quotes/:id', fn (Request $req) => self::update($req->param('id'), $req->body, $req->user), [
            'perm' => ['quotes.write'], 'body' => ['lines' => ['opt|arr|min:1|max:100', 'of' => $line]] + $shared,
        ]);
        $r->patch('/quotes/:id/send', fn (Request $req) => self::send($req->param('id'), $req->user), ['perm' => ['quotes.write']]);
        $r->patch('/quotes/:id/reject', fn (Request $req) => self::reject($req->param('id'), $req->body, $req->user), [
            'perm' => ['quotes.write'], 'body' => ['reason' => 'opt|string|max:2000'],
        ]);
        $r->post('/quotes/:id/accept', fn (Request $req) => self::accept($req->param('id'), $req->body, $req->user), [
            'perm' => ['quotes.write'], 'body' => [
                'siteId' => 'opt|uuid', 'frequency' => 'req|enum:ContractFrequency', 'startDate' => 'req|date', 'endDate' => 'req|date',
                'visitsPerPeriod' => 'opt|num|min:1', 'scope' => 'opt|string|max:5000',
            ],
        ]);
        $r->post('/quotes/:id/revise', fn (Request $req) => self::revise($req->param('id'), $req->user), ['perm' => ['quotes.write']]);
    }
}
