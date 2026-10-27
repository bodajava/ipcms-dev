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
use Ipcms\Support\Dec;
use Ipcms\Support\LeadRules;
use Ipcms\Support\Page;
use Ipcms\Support\ReportWindow;

/**
 * Marketing (campaigns, ads, activity log, KPIs, targets) and the lead pipeline.
 * Port of backend/src/marketing/*.
 */
final class MarketingModule
{
    private const COUNTED_SPEND = ['APPROVED', 'PAID'];
    private const TERMINAL = ['CANCELLED', 'COMPLETED'];
    private const MONTH_RE = '/^\d{4}-(0[1-9]|1[0-2])$/';
    private const DAY_MS = 86400000;

    private static ?array $enums = null;

    /** @return list<string> */
    private static function enumValues(string $name): array
    {
        self::$enums ??= (require dirname(__DIR__) . '/Generated/schema.php')['enums'];
        return self::$enums[$name] ?? [];
    }

    private static function user(): array
    {
        return ['select' => ['id' => true, 'fullName' => true]];
    }

    private static function branchSel(): array
    {
        return ['select' => ['id' => true, 'nameAr' => true, 'nameEn' => true]];
    }

    private static function iso(\DateTimeInterface $d): string
    {
        return Accounting::isoInstant($d);
    }

    private static function ms(\DateTimeInterface $d): int
    {
        return (int)$d->format('U') * 1000 + (int)$d->format('v');
    }

    /** ratio(): a percentage with $dp places, or null when there is nothing to divide by. */
    public static function ratio(int|float $n, int|float $d, int $dp = 1): int|float|null
    {
        if (!$d) return null;
        $f = 10 ** $dp;
        return ReportWindow::num(ReportWindow::round(($n / $d) * 100 * $f) / $f);
    }

    public static function moneyRatio(string $n, int|string $d): ?string
    {
        if (Dec::isZero($d)) return null;
        return Dec::round(Dec::div($n, $d), 2);
    }

    private static function date(string $iso): \DateTimeImmutable
    {
        return Clock::parse($iso);
    }

    private static function validMonth(?string $m): void
    {
        if ($m !== null && !preg_match(self::MONTH_RE, $m)) {
            throw HttpException::badRequest(['month must match /^\d{4}-(0[1-9]|1[0-2])$/ regular expression']);
        }
    }

    /** @return array{0:\DateTimeImmutable,1:\DateTimeImmutable} */
    private static function monthBounds(?string $month): array
    {
        if ($month) {
            [$y, $m] = array_map('intval', explode('-', $month));
        } else {
            $now = Orm::now();
            $y = (int)$now->format('Y');
            $m = (int)$now->format('n');
        }
        $start = new \DateTimeImmutable(sprintf('%04d-%02d-01 00:00:00', $y, $m), Orm::utc());
        return [$start, $start->modify('+1 month')];
    }

    // ======================================================================
    // Campaigns
    // ======================================================================

    /** Spend, lead and win counts for a page of campaigns. @return callable(string,string):array */
    private static function statsFor(array $ids): callable
    {
        $orm = App::orm();
        $spend = $leads = [];
        if ($ids) {
            $spend = $orm->expense->groupBy([
                'by' => ['campaignId'],
                'where' => ['campaignId' => ['in' => $ids], 'status' => ['in' => self::COUNTED_SPEND]],
                '_sum' => ['amount' => true],
            ]);
            $leads = $orm->lead->groupBy([
                'by' => ['campaignId', 'status'],
                'where' => ['campaignId' => ['in' => $ids]],
                '_count' => ['_all' => true],
            ]);
        }
        return function (string $id, string $budget) use ($spend, $leads): array {
            $spent = '0';
            foreach ($spend as $s) if ($s['campaignId'] === $id) {
                $spent = $s['_sum']['amount'] ?? '0';
                break;
            }
            $leadCount = $wonCount = 0;
            foreach ($leads as $l) {
                if ($l['campaignId'] !== $id) continue;
                $leadCount += $l['_count']['_all'];
                if ($l['status'] === 'WON') $wonCount += $l['_count']['_all'];
            }
            return [
                'spend' => Dec::norm($spent),
                'budgetUsedPct' => Dec::isZero($budget) ? null : ReportWindow::num((float)Dec::round(Dec::mul(Dec::div($spent, $budget), 100), 1)),
                'leadCount' => $leadCount,
                'wonCount' => $wonCount,
                'costPerLead' => self::moneyRatio($spent, $leadCount),
            ];
        };
    }

    private static function campaignFindOne(string $id): array
    {
        $orm = App::orm();
        $campaign = $orm->marketingCampaign->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'owner' => self::user(),
                'createdBy' => self::user(),
                'branch' => self::branchSel(),
                'ads' => ['orderBy' => ['createdAt' => 'asc']],
                'leads' => [
                    'orderBy' => ['createdAt' => 'desc'],
                    'take' => 20,
                    'select' => [
                        'id' => true, 'reference' => true, 'contactName' => true, 'companyName' => true, 'status' => true,
                        'createdAt' => true, 'assignedTo' => self::user(),
                    ],
                ],
                'expenses' => [
                    'orderBy' => ['incurredOn' => 'desc'],
                    'select' => [
                        'id' => true, 'amount' => true, 'incurredOn' => true, 'description' => true, 'status' => true,
                        'reference' => true, 'payee' => true, 'recordedBy' => self::user(),
                    ],
                ],
            ],
        ]);
        if (!$campaign) throw HttpException::notFound('Campaign not found');
        $stats = self::statsFor([$id]);
        $adLeads = $orm->lead->groupBy([
            'by' => ['adId'],
            'where' => ['campaignId' => $id, 'adId' => ['not' => null]],
            '_count' => ['_all' => true],
        ]);
        $out = $campaign;
        foreach ($stats($id, $campaign['budget']) as $k => $v) $out[$k] = $v;
        $out['ads'] = array_map(function (array $ad) use ($adLeads) {
            $n = 0;
            foreach ($adLeads as $a) if ($a['adId'] === $ad['id']) {
                $n = $a['_count']['_all'];
                break;
            }
            return $ad + ['ctrPct' => self::ratio($ad['clicks'], $ad['impressions'], 2), 'leads' => $n];
        }, $campaign['ads']);
        return $out;
    }

    private static function assertDates(\DateTimeInterface $start, ?\DateTimeInterface $end): void
    {
        if ($end && $end < $start) throw HttpException::badRequest('A campaign cannot end before it starts');
    }

    private static function assertMetrics(int $impressions, int $clicks): void
    {
        if ($clicks > $impressions) throw HttpException::badRequest('An ad cannot have more clicks than impressions');
    }

    private static function assertTrackingCode(?string $code, ?string $adId = null): void
    {
        if ($code === null || $code === '') return;
        $clash = App::orm()->marketingAd->findUnique(['where' => ['trackingCode' => $code]]);
        if ($clash && $clash['id'] !== $adId) throw HttpException::conflict('That tracking code is already in use');
    }

    /** Rules every logged activity obeys, lead-bound or not. */
    private static function assertActivity(array $dto): void
    {
        if (($dto['kind'] ?? null) === 'STATUS_CHANGE') throw HttpException::badRequest('Status changes are recorded by changing the status');
        if ((($dto['latitude'] ?? null) === null) !== (($dto['longitude'] ?? null) === null)) {
            throw HttpException::badRequest('Give both latitude and longitude, or neither');
        }
        if (!empty($dto['occurredAt']) && self::ms(self::date($dto['occurredAt'])) > self::ms(Orm::now()) + 60000) {
            throw HttpException::badRequest('An activity cannot be logged in the future');
        }
    }

    private static function activityData(array $dto, string $userId): array
    {
        return [
            'kind' => $dto['kind'],
            'userId' => $userId,
            'campaignId' => $dto['campaignId'] ?? null,
            'occurredAt' => !empty($dto['occurredAt']) ? self::date($dto['occurredAt']) : Orm::now(),
            'durationMinutes' => $dto['durationMinutes'] ?? null,
            'location' => $dto['location'] ?? null,
            'latitude' => ($dto['latitude'] ?? null) !== null ? Dec::norm($dto['latitude']) : null,
            'longitude' => ($dto['longitude'] ?? null) !== null ? Dec::norm($dto['longitude']) : null,
            'outcome' => $dto['outcome'] ?? null,
            'notes' => $dto['notes'] ?? null,
        ];
    }

    private static function activityRules(): array
    {
        return [
            'kind' => 'req|enum:MarketingActivityKind', 'occurredAt' => 'opt|date',
            'durationMinutes' => 'opt|int|min:0|max:1440', 'location' => 'opt|string|max:191',
            'latitude' => 'opt|num|min:-90|max:90', 'longitude' => 'opt|num|min:-180|max:180',
            'outcome' => 'opt|string|max:191', 'notes' => 'opt|string|max:5000',
            'campaignId' => 'opt|uuid', 'nextFollowUpAt' => 'opt|date',
        ];
    }

    // ======================================================================
    // KPIs
    // ======================================================================

    private static function leadWhereFor(array $scope): array
    {
        $w = [];
        if ($scope['window']) $w['createdAt'] = ['gte' => $scope['window'][0], 'lte' => $scope['window'][1]];
        if (!empty($scope['campaignId'])) $w['campaignId'] = $scope['campaignId'];
        if (!empty($scope['channel'])) $w['campaign'] = ['is' => ['channel' => $scope['channel']]];
        if (!empty($scope['branchId'])) $w['branchId'] = $scope['branchId'];
        return $w;
    }

    private static function spendWhereFor(array $scope): array
    {
        $w = ['category' => 'MARKETING', 'status' => ['in' => self::COUNTED_SPEND]];
        if ($scope['window']) $w['incurredOn'] = ['gte' => $scope['window'][0], 'lte' => $scope['window'][1]];
        if (!empty($scope['campaignId'])) $w['campaignId'] = $scope['campaignId'];
        if (!empty($scope['channel'])) $w['campaign'] = ['is' => ['channel' => $scope['channel']]];
        if (!empty($scope['branchId'])) $w['branchId'] = $scope['branchId'];
        return $w;
    }

    /** @param array{window:?array,campaignId?:?string,channel?:?string,branchId?:?string} $scope */
    private static function compute(array $scope): array
    {
        $orm = App::orm();
        $leadWhere = self::leadWhereFor($scope);
        $spendWhere = self::spendWhereFor($scope);
        $reached = fn (string $field) => $orm->lead->count(['where' => array_merge($leadWhere, [$field => ['not' => null]])]);

        $leads = $orm->lead->count(['where' => $leadWhere]);
        $contacted = $reached('contactedAt');
        $qualified = $reached('qualifiedAt');
        $quoted = $reached('quotedAt');
        $won = $reached('wonAt');
        $lost = $reached('lostAt');
        $bySourceRows = $orm->lead->groupBy(['by' => ['source', 'status'], 'where' => $leadWhere, '_count' => ['_all' => true]]);
        $byStatusRows = $orm->lead->groupBy(['by' => ['status'], 'where' => $leadWhere, '_count' => ['_all' => true]]);
        $spend = $orm->expense->aggregate(['where' => $spendWhere, '_sum' => ['amount' => true]]);
        $unattributed = (!empty($scope['campaignId']) || !empty($scope['channel']))
            ? null
            : $orm->expense->aggregate(['where' => array_merge($spendWhere, ['campaignId' => null]), '_sum' => ['amount' => true]]);
        $booked = $orm->contract->aggregate([
            'where' => ['quote' => ['is' => ['lead' => ['is' => $leadWhere]]]],
            '_sum' => ['value' => true],
        ]);
        $invoiced = $orm->invoice->aggregate([
            'where' => [
                'status' => ['notIn' => ['DRAFT', 'CANCELLED']],
                'contract' => ['is' => ['quote' => ['is' => ['lead' => ['is' => $leadWhere]]]]],
            ],
            '_sum' => ['subtotal' => true],
        ]);
        $wonDates = $orm->lead->findMany([
            'where' => array_merge($leadWhere, ['wonAt' => ['not' => null]]),
            'select' => ['createdAt' => true, 'wonAt' => true],
            'take' => 5000,
        ]);
        $spendByCampaign = $orm->expense->groupBy([
            'by' => ['campaignId'],
            'where' => array_merge($spendWhere, ['campaignId' => ['not' => null]]),
            '_sum' => ['amount' => true],
        ]);
        $leadsByCampaign = $orm->lead->groupBy([
            'by' => ['campaignId', 'status'],
            'where' => array_merge($leadWhere, ['campaignId' => ['not' => null]]),
            '_count' => ['_all' => true],
        ]);

        $spent = $spend['_sum']['amount'] ?? '0';
        $bookedValue = $booked['_sum']['value'] ?? '0';
        $invoicedRevenue = $invoiced['_sum']['subtotal'] ?? '0';
        $roi = fn (string $revenue) => Dec::isZero($spent)
            ? null
            : ReportWindow::num((float)Dec::round(Dec::mul(Dec::div(Dec::sub($revenue, $spent), $spent), 100), 1));

        $sources = [];
        foreach ($bySourceRows as $r) {
            $s = $sources[$r['source']] ?? ['leads' => 0, 'won' => 0];
            $s['leads'] += $r['_count']['_all'];
            if ($r['status'] === 'WON') $s['won'] += $r['_count']['_all'];
            $sources[$r['source']] = $s;
        }

        $campaignIds = [];
        foreach ($spendByCampaign as $s) $campaignIds[$s['campaignId']] = true;
        foreach ($leadsByCampaign as $l) $campaignIds[$l['campaignId']] = true;
        $channelOf = [];
        if ($campaignIds) {
            foreach ($orm->marketingCampaign->findMany(['where' => ['id' => ['in' => array_keys($campaignIds)]], 'select' => ['id' => true, 'channel' => true]]) as $c) {
                $channelOf[$c['id']] = $c['channel'];
            }
        }
        $channels = [];
        foreach ($spendByCampaign as $s) {
            $ch = $channelOf[$s['campaignId']] ?? 'OTHER';
            $b = $channels[$ch] ?? ['spend' => '0', 'leads' => 0, 'won' => 0];
            $b['spend'] = Dec::add($b['spend'], $s['_sum']['amount'] ?? '0');
            $channels[$ch] = $b;
        }
        foreach ($leadsByCampaign as $l) {
            $ch = $channelOf[$l['campaignId']] ?? 'OTHER';
            $b = $channels[$ch] ?? ['spend' => '0', 'leads' => 0, 'won' => 0];
            $b['leads'] += $l['_count']['_all'];
            if ($l['status'] === 'WON') $b['won'] += $l['_count']['_all'];
            $channels[$ch] = $b;
        }

        $days = [];
        foreach ($wonDates as $l) if ($l['wonAt']) $days[] = (self::ms($l['wonAt']) - self::ms($l['createdAt'])) / self::DAY_MS;

        $byStatus = [];
        foreach (self::enumValues('LeadStatus') as $st) {
            $n = 0;
            foreach ($byStatusRows as $r) if ($r['status'] === $st) {
                $n = $r['_count']['_all'];
                break;
            }
            $byStatus[$st] = $n;
        }

        $bySource = [];
        foreach ($sources as $source => $v) $bySource[] = ['source' => $source] + $v;
        usort($bySource, fn ($a, $b) => $b['leads'] <=> $a['leads']);
        $byChannel = [];
        foreach ($channels as $channel => $v) {
            $byChannel[] = ['channel' => $channel, 'spend' => $v['spend'], 'leads' => $v['leads'], 'won' => $v['won'], 'costPerLead' => self::moneyRatio($v['spend'], $v['leads'])];
        }
        usort($byChannel, fn ($a, $b) => ((float)$b['spend'] <=> (float)$a['spend']) ?: ($b['leads'] <=> $a['leads']));

        return [
            'from' => $scope['window'] ? self::iso($scope['window'][0]) : null,
            'to' => $scope['window'] ? self::iso($scope['window'][1]) : null,
            'leads' => $leads,
            'funnel' => ['contacted' => $contacted, 'qualified' => $qualified, 'quoted' => $quoted, 'won' => $won, 'lost' => $lost],
            'byStatus' => $byStatus,
            'conversionRate' => self::ratio($won, $leads),
            'qualificationRate' => self::ratio($qualified, $leads),
            'spend' => Dec::norm($spent),
            'unattributedSpend' => $unattributed ? Dec::norm($unattributed['_sum']['amount'] ?? '0') : null,
            'costPerLead' => self::moneyRatio($spent, $leads),
            'costPerAcquisition' => self::moneyRatio($spent, $won),
            'bookedValue' => Dec::norm($bookedValue),
            'invoicedRevenue' => Dec::norm($invoicedRevenue),
            'roiPct' => $roi($invoicedRevenue),
            'bookedRoiPct' => $roi($bookedValue),
            'avgDaysToWin' => $days ? ReportWindow::num(ReportWindow::round(array_sum($days) / count($days) * 10) / 10) : null,
            'bySource' => $bySource,
            'byChannel' => $byChannel,
        ];
    }

    private static function achievement(float $actual, float $target): int|float|null
    {
        return $target > 0 ? ReportWindow::num(ReportWindow::round($actual / $target * 1000) / 10) : null;
    }

    // ======================================================================
    // Leads
    // ======================================================================

    private static function leadInclude(): array
    {
        return [
            'assignedTo' => self::user(),
            'campaign' => ['select' => ['id' => true, 'reference' => true, 'name' => true]],
            'ad' => ['select' => ['id' => true, 'name' => true]],
            'customer' => ['select' => ['id' => true, 'code' => true, 'name' => true]],
        ];
    }

    private static function manageAll(array $user): bool
    {
        return App::permissions()->has($user, 'leads.manageAll');
    }

    private static function assertCanModify(array $lead, array $user): void
    {
        if (!$lead['assignedToId'] || $lead['assignedToId'] === $user['sub']) return;
        if (self::manageAll($user)) return;
        throw HttpException::forbidden('This lead is assigned to someone else; ask them or a manager');
    }

    private static function loadLead(string $id): array
    {
        return App::orm()->lead->findUnique(['where' => ['id' => $id]]) ?? throw HttpException::notFound('Lead not found');
    }

    private static function leadWhere(array $q, array $user): array
    {
        $and = [];
        if (!empty($q['status'])) $and[] = ['status' => $q['status']];
        if (!empty($q['source'])) $and[] = ['source' => $q['source']];
        if (!empty($q['campaignId'])) $and[] = ['campaignId' => $q['campaignId']];
        if (!empty($q['assignedToId'])) $and[] = ['assignedToId' => $q['assignedToId']];
        if (($q['mine'] ?? null) === 'true') $and[] = ['assignedToId' => $user['sub']];
        if (!empty($q['due'])) {
            $today = Accounting::date();
            $tomorrow = Accounting::addDays($today, 1);
            $and[] = [
                'status' => ['in' => LeadRules::OPEN_STATUSES],
                'nextFollowUpAt' => $q['due'] === 'overdue' ? ['lt' => $today] : ['gte' => $today, 'lt' => $tomorrow],
            ];
        }
        $term = trim((string)($q['q'] ?? ''));
        if ($term !== '') {
            $digits = LeadRules::normalizePhone($term);
            $or = [['reference' => ['contains' => $term]], ['contactName' => ['contains' => $term]], ['companyName' => ['contains' => $term]]];
            if (strlen($digits) >= 4) $or[] = ['phoneNormalized' => ['contains' => $digits]];
            $and[] = ['OR' => $or];
        }
        return $and ? ['AND' => $and] : [];
    }

    /** Campaign and ad must agree, and a closed campaign takes no new leads. @return array{campaignId:?string,adId:?string} */
    private static function resolveAttribution(string $source, ?string $campaignId, ?string $adId): array
    {
        $orm = App::orm();
        $campaign = $campaignId ?: null;
        if ($adId) {
            $ad = $orm->marketingAd->findUnique(['where' => ['id' => $adId]]);
            if (!$ad) throw HttpException::notFound('Ad not found');
            if ($campaign && $campaign !== $ad['campaignId']) throw HttpException::badRequest('That ad belongs to a different campaign');
            $campaign = $ad['campaignId'];
        }
        if ($source === 'CAMPAIGN' && !$campaign) throw HttpException::badRequest('Name the campaign this lead came from');
        if ($campaign) {
            $c = $orm->marketingCampaign->findUnique(['where' => ['id' => $campaign]]);
            if (!$c) throw HttpException::notFound('Campaign not found');
            if ($c['status'] === 'CANCELLED') throw HttpException::badRequest('That campaign was cancelled');
        }
        return ['campaignId' => $campaign, 'adId' => $adId ?: null];
    }

    private static function assertAssignee(string $userId): void
    {
        $user = App::orm()->user->findUnique(['where' => ['id' => $userId], 'include' => ['role' => true]]);
        if (!$user || !$user['isActive']) throw HttpException::badRequest('No such active user');
        if (!App::permissions()->has(['sub' => $user['id'], 'role' => $user['role']['name']], 'leads.write')) {
            throw HttpException::badRequest('That person cannot work leads');
        }
    }

    private static function leadRules(): array
    {
        return [
            'contactName' => 'req|string|min:2|max:191', 'companyName' => 'opt|string|max:191',
            'phone' => 'req|string|min:6|max:40', 'email' => 'opt|string|max:191', 'city' => 'opt|string|max:191',
            'address' => 'opt|string|max:191', 'customerType' => 'opt|enum:CustomerType', 'facilityType' => 'opt|enum:FacilityType',
            'interest' => 'opt|string|max:5000', 'estimatedValue' => 'opt|num|min:0', 'source' => 'req|enum:LeadSource',
            'referredBy' => 'opt|string|max:191', 'campaignId' => 'opt|uuid', 'adId' => 'opt|uuid', 'assignedToId' => 'opt|uuid',
            'branchId' => 'opt|uuid', 'nextFollowUpAt' => 'opt|date',
        ];
    }

    private static function optional(array $rules): array
    {
        return array_map(fn ($r) => is_array($r) ? $r : preg_replace('/^req/', 'opt', $r), $rules);
    }

    // ======================================================================
    // Routes
    // ======================================================================

    public static function register(Router $r): void
    {
        self::registerMarketing($r);
        self::registerLeads($r);
    }

    private static function registerMarketing(Router $r): void
    {
        $view = ['marketing.view'];
        $manage = ['marketing.manageCampaigns'];

        $r->get('/marketing/campaigns', function (Request $req) {
            $orm = App::orm();
            $p = Page::from($req->query);
            $q = $req->query;
            $where = [];
            if (!empty($q['status'])) $where['status'] = $q['status'];
            if (!empty($q['channel'])) $where['channel'] = $q['channel'];
            if ($p->q !== null) $where['OR'] = [['reference' => ['contains' => $p->q]], ['name' => ['contains' => $p->q]]];
            $items = $orm->marketingCampaign->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize,
                'orderBy' => [['startDate' => 'desc'], ['createdAt' => 'desc']],
                'include' => ['owner' => self::user(), 'branch' => self::branchSel(), '_count' => ['select' => ['ads' => true]]],
            ]);
            $total = $orm->marketingCampaign->count(['where' => $where]);
            $stats = self::statsFor(array_column($items, 'id'));
            return $p->envelope(array_map(fn ($c) => $c + $stats($c['id'], $c['budget']), $items), $total);
        }, ['perm' => $view, 'query' => Page::RULES + ['status' => 'opt|enum:CampaignStatus', 'channel' => 'opt|enum:MarketingChannel']]);

        $r->get('/marketing/campaigns/:id/performance', function (Request $req) {
            $id = $req->param('id');
            $orm = App::orm();
            $campaign = $orm->marketingCampaign->findUnique(['where' => ['id' => $id], 'include' => ['ads' => ['orderBy' => ['createdAt' => 'asc']]]]);
            if (!$campaign) throw HttpException::notFound('Campaign not found');
            $base = self::compute(['window' => null, 'campaignId' => $id]);
            $adLeads = $orm->lead->groupBy([
                'by' => ['adId', 'status'], 'where' => ['campaignId' => $id, 'adId' => ['not' => null]], '_count' => ['_all' => true],
            ]);
            $base['ads'] = array_map(function (array $ad) use ($adLeads) {
                $leads = $won = 0;
                foreach ($adLeads as $row) {
                    if ($row['adId'] !== $ad['id']) continue;
                    $leads += $row['_count']['_all'];
                    if ($row['status'] === 'WON') $won += $row['_count']['_all'];
                }
                return [
                    'id' => $ad['id'], 'name' => $ad['name'], 'status' => $ad['status'], 'impressions' => $ad['impressions'], 'clicks' => $ad['clicks'],
                    'ctrPct' => self::ratio($ad['clicks'], $ad['impressions'], 2), 'leads' => $leads, 'won' => $won,
                ];
            }, $campaign['ads']);
            return $base;
        }, ['perm' => $view]);

        $r->get('/marketing/campaigns/:id', fn (Request $req) => self::campaignFindOne($req->param('id')), ['perm' => $view]);

        $r->post('/marketing/campaigns', function (Request $req) {
            $b = $req->body;
            $start = self::date($b['startDate']);
            $end = !empty($b['endDate']) ? self::date($b['endDate']) : null;
            self::assertDates($start, $end);
            $rest = array_diff_key($b, array_flip(['startDate', 'endDate', 'budget']));
            return App::reference()->withReference('marketingCampaign', fn (string $reference) => App::orm()->marketingCampaign->create(['data' => $rest + [
                'reference' => $reference, 'startDate' => $start, 'endDate' => $end,
                'budget' => Dec::norm($b['budget'] ?? 0), 'createdById' => $req->user['sub'],
            ]]));
        }, ['perm' => $manage, 'body' => [
            'name' => 'req|string|min:2|max:191', 'channel' => 'req|enum:MarketingChannel', 'objective' => 'opt|string|max:5000',
            'targetAudience' => 'opt|string|max:191', 'startDate' => 'req|date', 'endDate' => 'opt|date', 'budget' => 'opt|num|min:0',
            'branchId' => 'opt|uuid', 'ownerId' => 'opt|uuid',
        ]]);

        $r->patch('/marketing/campaigns/:id', function (Request $req) {
            $id = $req->param('id');
            $orm = App::orm();
            $b = $req->body;
            $campaign = $orm->marketingCampaign->findUnique(['where' => ['id' => $id]]);
            if (!$campaign) throw HttpException::notFound('Campaign not found');
            if ($campaign['status'] === 'CANCELLED') throw HttpException::badRequest('A cancelled campaign cannot be changed');
            if ($campaign['status'] === 'COMPLETED' && ($b['status'] ?? null) !== 'ACTIVE') {
                throw HttpException::badRequest('A completed campaign can only be reopened as active');
            }
            $start = !empty($b['startDate']) ? self::date($b['startDate']) : $campaign['startDate'];
            $end = array_key_exists('endDate', $b) ? (!empty($b['endDate']) ? self::date($b['endDate']) : null) : $campaign['endDate'];
            self::assertDates($start, $end);
            $rest = array_diff_key($b, array_flip(['startDate', 'endDate', 'budget']));
            $data = $rest + ['startDate' => $start, 'endDate' => $end];
            if (array_key_exists('budget', $b)) $data['budget'] = Dec::norm($b['budget']);
            return $orm->marketingCampaign->update(['where' => ['id' => $id], 'data' => $data]);
        }, ['perm' => $manage, 'body' => [
            'name' => 'opt|string|min:2|max:191', 'channel' => 'opt|enum:MarketingChannel', 'objective' => 'opt|string|max:5000',
            'targetAudience' => 'opt|string|max:191', 'startDate' => 'opt|date', 'endDate' => 'opt|date', 'budget' => 'opt|num|min:0',
            'branchId' => 'opt|uuid', 'ownerId' => 'opt|uuid', 'status' => 'opt|enum:CampaignStatus',
        ]]);

        $adRules = [
            'name' => 'req|string|min:2|max:191', 'channel' => 'opt|enum:MarketingChannel', 'placement' => 'opt|string|max:191',
            'url' => 'opt|string|max:1000', 'trackingCode' => 'opt|string|max:64', 'status' => 'opt|enum:AdStatus',
            'startDate' => 'opt|date', 'endDate' => 'opt|date', 'impressions' => 'opt|int|min:0', 'clicks' => 'opt|int|min:0',
        ];

        $r->post('/marketing/campaigns/:id/ads', function (Request $req) {
            $campaignId = $req->param('id');
            $orm = App::orm();
            $b = $req->body;
            $campaign = $orm->marketingCampaign->findUnique(['where' => ['id' => $campaignId]]);
            if (!$campaign) throw HttpException::notFound('Campaign not found');
            if (in_array($campaign['status'], self::TERMINAL, true)) throw HttpException::badRequest('This campaign is closed');
            self::assertMetrics($b['impressions'] ?? 0, $b['clicks'] ?? 0);
            self::assertTrackingCode($b['trackingCode'] ?? null);
            $rest = array_diff_key($b, array_flip(['startDate', 'endDate', 'trackingCode']));
            $code = trim((string)($b['trackingCode'] ?? ''));
            return $orm->marketingAd->create(['data' => $rest + [
                'campaignId' => $campaignId,
                'trackingCode' => $code === '' ? null : $code,
                'startDate' => !empty($b['startDate']) ? self::date($b['startDate']) : null,
                'endDate' => !empty($b['endDate']) ? self::date($b['endDate']) : null,
            ]]);
        }, ['perm' => $manage, 'body' => $adRules]);

        $r->patch('/marketing/ads/:id', function (Request $req) {
            $id = $req->param('id');
            $orm = App::orm();
            $b = $req->body;
            $ad = $orm->marketingAd->findUnique(['where' => ['id' => $id]]);
            if (!$ad) throw HttpException::notFound('Ad not found');
            self::assertMetrics($b['impressions'] ?? $ad['impressions'], $b['clicks'] ?? $ad['clicks']);
            self::assertTrackingCode($b['trackingCode'] ?? null, $id);
            $data = array_diff_key($b, array_flip(['startDate', 'endDate', 'trackingCode']));
            if (array_key_exists('trackingCode', $b)) {
                $code = trim((string)($b['trackingCode'] ?? ''));
                $data['trackingCode'] = $code === '' ? null : $code;
            }
            if (array_key_exists('startDate', $b)) $data['startDate'] = !empty($b['startDate']) ? self::date($b['startDate']) : null;
            if (array_key_exists('endDate', $b)) $data['endDate'] = !empty($b['endDate']) ? self::date($b['endDate']) : null;
            return $orm->marketingAd->update(['where' => ['id' => $id], 'data' => $data]);
        }, ['perm' => $manage, 'body' => self::optional($adRules)]);

        $r->delete('/marketing/ads/:id', function (Request $req) {
            $id = $req->param('id');
            $orm = App::orm();
            $ad = $orm->marketingAd->findUnique(['where' => ['id' => $id], 'include' => ['_count' => ['select' => ['leads' => true]]]]);
            if (!$ad) throw HttpException::notFound('Ad not found');
            if ($ad['_count']['leads'] > 0) throw HttpException::badRequest('This ad has produced leads; set it to ended instead');
            $orm->marketingAd->delete(['where' => ['id' => $id]]);
            return ['success' => true];
        }, ['perm' => $manage]);

        $r->get('/marketing/activities', function (Request $req) {
            $orm = App::orm();
            $p = Page::from($req->query);
            $q = $req->query;
            $w = ReportWindow::of($q['from'] ?? null, $q['to'] ?? null, 30);
            $where = ['occurredAt' => ['gte' => $w['start'], 'lte' => $w['end']]];
            foreach (['userId', 'kind', 'campaignId'] as $k) if (!empty($q[$k])) $where[$k] = $q[$k];
            $items = $orm->marketingActivity->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['occurredAt' => 'desc'],
                'include' => [
                    'user' => self::user(),
                    'lead' => ['select' => ['id' => true, 'reference' => true, 'contactName' => true]],
                    'campaign' => ['select' => ['id' => true, 'reference' => true, 'name' => true]],
                ],
            ]);
            return $p->envelope($items, $orm->marketingActivity->count(['where' => $where]));
        }, ['perm' => $view, 'query' => Page::RULES + [
            'userId' => 'opt|uuid', 'kind' => 'opt|enum:MarketingActivityKind', 'campaignId' => 'opt|uuid', 'from' => 'opt|date', 'to' => 'opt|date',
        ]]);

        $r->post('/marketing/activities', function (Request $req) {
            $b = $req->body;
            self::assertActivity($b);
            if (!empty($b['campaignId'])) {
                if (!App::orm()->marketingCampaign->findUnique(['where' => ['id' => $b['campaignId']]])) throw HttpException::notFound('Campaign not found');
            }
            return App::orm()->marketingActivity->create(['data' => self::activityData($b, $req->user['sub'])]);
        }, ['perm' => ['leads.write'], 'body' => self::activityRules()]);

        $r->get('/marketing/kpis', function (Request $req) {
            $q = $req->query;
            $w = ReportWindow::of($q['from'] ?? null, $q['to'] ?? null, 90);
            return self::compute([
                'window' => [$w['start'], $w['end']], 'campaignId' => $q['campaignId'] ?? null,
                'channel' => $q['channel'] ?? null, 'branchId' => $q['branchId'] ?? null,
            ]);
        }, ['perm' => $view, 'query' => [
            'from' => 'opt|date', 'to' => 'opt|date', 'campaignId' => 'opt|uuid', 'channel' => 'opt|enum:MarketingChannel', 'branchId' => 'opt|uuid',
        ]]);

        $r->get('/marketing/team-performance', function (Request $req) {
            $month = isset($req->query['month']) ? (string)$req->query['month'] : null;
            self::validMonth($month);
            return self::teamPerformance($month);
        }, ['perm' => $view]);

        $r->put('/marketing/targets', function (Request $req) {
            $b = $req->body;
            self::validMonth($b['month'] ?? null);
            $orm = App::orm();
            $target = $orm->user->findUnique(['where' => ['id' => $b['userId']], 'include' => ['role' => true]]);
            if (!$target || !$target['isActive']) throw HttpException::badRequest('No such active user');
            if (!App::permissions()->has(['sub' => $target['id'], 'role' => $target['role']['name']], 'leads.write')) {
                throw HttpException::badRequest('Targets are set for people who work leads');
            }
            [$start] = self::monthBounds($b['month']);
            $data = [
                'leadsTarget' => $b['leadsTarget'], 'wonTarget' => $b['wonTarget'], 'visitsTarget' => $b['visitsTarget'],
                'revenueTarget' => Dec::norm($b['revenueTarget']), 'setById' => $req->user['sub'],
            ];
            return $orm->marketingTarget->upsert([
                'where' => ['userId_month' => ['userId' => $b['userId'], 'month' => $start]],
                'create' => ['userId' => $b['userId'], 'month' => $start] + $data,
                'update' => $data,
            ]);
        }, ['perm' => ['marketing.setTargets'], 'body' => [
            'userId' => 'req|uuid', 'month' => 'req|string', 'leadsTarget' => 'req|int|min:0', 'wonTarget' => 'req|int|min:0',
            'visitsTarget' => 'req|int|min:0', 'revenueTarget' => 'req|num|min:0',
        ]]);
    }

    private static function teamPerformance(?string $month): array
    {
        $orm = App::orm();
        [$start, $end] = self::monthBounds($month);
        $inMonth = ['gte' => $start, 'lt' => $end];
        $assigned = $orm->lead->groupBy(['by' => ['assignedToId'], 'where' => ['createdAt' => $inMonth, 'assignedToId' => ['not' => null]], '_count' => ['_all' => true]]);
        $won = $orm->lead->groupBy(['by' => ['assignedToId'], 'where' => ['wonAt' => $inMonth, 'assignedToId' => ['not' => null]], '_count' => ['_all' => true]]);
        $activities = $orm->marketingActivity->groupBy([
            'by' => ['userId', 'kind'], 'where' => ['occurredAt' => $inMonth, 'kind' => ['not' => 'STATUS_CHANGE']], '_count' => ['_all' => true],
        ]);
        $contracts = $orm->contract->findMany([
            'where' => ['createdAt' => $inMonth, 'quote' => ['is' => ['lead' => ['isNot' => null]]]],
            'select' => ['value' => true, 'quote' => ['select' => ['lead' => ['select' => ['assignedToId' => true]]]]],
            'take' => 5000,
        ]);
        $targets = $orm->marketingTarget->findMany(['where' => ['month' => $start]]);
        $marketers = $orm->user->findMany(['where' => ['isActive' => true, 'role' => ['name' => 'MARKETING']], 'select' => ['id' => true]]);

        $ids = [];
        foreach ($marketers as $m) $ids[$m['id']] = true;
        foreach ($assigned as $a) $ids[$a['assignedToId']] = true;
        foreach ($targets as $t) $ids[$t['userId']] = true;
        $users = $orm->user->findMany([
            'where' => ['id' => ['in' => array_keys($ids)]],
            'select' => ['id' => true, 'fullName' => true, 'isActive' => true, 'role' => ['select' => ['name' => true]]],
            'orderBy' => ['fullName' => 'asc'],
        ]);

        $rows = [];
        foreach ($users as $u) {
            $leadsAssigned = 0;
            foreach ($assigned as $a) if ($a['assignedToId'] === $u['id']) $leadsAssigned = $a['_count']['_all'];
            $wonCount = 0;
            foreach ($won as $w) if ($w['assignedToId'] === $u['id']) $wonCount = $w['_count']['_all'];
            $mine = array_values(array_filter($activities, fn ($a) => $a['userId'] === $u['id']));
            $byKind = [];
            foreach ($mine as $a) $byKind[$a['kind']] = $a['_count']['_all'];
            $visits = ($byKind['SITE_VISIT'] ?? 0) + ($byKind['FIELD_CANVASS'] ?? 0);
            $bookedValue = '0';
            foreach ($contracts as $c) {
                if (($c['quote']['lead']['assignedToId'] ?? null) === $u['id']) $bookedValue = Dec::add($bookedValue, $c['value']);
            }
            $target = null;
            foreach ($targets as $t) if ($t['userId'] === $u['id']) {
                $target = $t;
                break;
            }
            $rows[] = [
                'user' => ['id' => $u['id'], 'fullName' => $u['fullName'], 'role' => $u['role']['name']],
                'leadsAssigned' => $leadsAssigned,
                'won' => $wonCount,
                'activities' => array_sum(array_map(fn ($a) => $a['_count']['_all'], $mine)),
                'byKind' => $byKind ?: new \stdClass(),
                'visits' => $visits,
                'conversionRate' => self::ratio($wonCount, $leadsAssigned),
                'bookedValue' => $bookedValue,
                'target' => $target ? [
                    'leadsTarget' => $target['leadsTarget'], 'wonTarget' => $target['wonTarget'],
                    'visitsTarget' => $target['visitsTarget'], 'revenueTarget' => $target['revenueTarget'],
                ] : null,
                'achievement' => $target ? [
                    'leads' => self::achievement($leadsAssigned, $target['leadsTarget']),
                    'won' => self::achievement($wonCount, $target['wonTarget']),
                    'visits' => self::achievement($visits, $target['visitsTarget']),
                    'revenue' => self::achievement((float)$bookedValue, (float)$target['revenueTarget']),
                ] : null,
            ];
        }
        return ['month' => $start->format('Y-m'), 'rows' => $rows];
    }

    private static function registerLeads(Router $r): void
    {
        $read = ['leads.read'];
        $write = ['leads.write'];

        $r->get('/leads', function (Request $req) {
            $orm = App::orm();
            $p = Page::from($req->query);
            $where = self::leadWhere($req->query, $req->user);
            $items = $orm->lead->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize,
                'orderBy' => !empty($req->query['due']) ? [['nextFollowUpAt' => 'asc']] : [['createdAt' => 'desc']],
                'include' => self::leadInclude(),
            ]);
            return $p->envelope($items, $orm->lead->count(['where' => $where]));
        }, ['perm' => $read, 'query' => Page::RULES + [
            'status' => 'opt|enum:LeadStatus', 'source' => 'opt|enum:LeadSource', 'campaignId' => 'opt|uuid', 'assignedToId' => 'opt|uuid',
            'mine' => 'opt|in:true,false', 'due' => 'opt|in:today,overdue',
        ]]);

        $r->get('/leads/pipeline', function (Request $req) {
            $orm = App::orm();
            $mine = ($req->query['mine'] ?? null) === 'true';
            $campaignId = $req->query['campaignId'] ?? null;
            $where = ($mine ? ['assignedToId' => $req->user['sub']] : []) + ($campaignId ? ['campaignId' => $campaignId] : []);
            $rows = $orm->lead->groupBy(['by' => ['status'], 'where' => $where, '_count' => ['_all' => true]]);
            $counts = [];
            foreach (self::enumValues('LeadStatus') as $s) {
                $counts[$s] = 0;
                foreach ($rows as $row) if ($row['status'] === $s) $counts[$s] = $row['_count']['_all'];
            }
            $today = Accounting::date();
            $own = $mine ? ['assignedToId' => $req->user['sub']] : [];
            $overdue = $orm->lead->count(['where' => ['status' => ['in' => LeadRules::OPEN_STATUSES], 'nextFollowUpAt' => ['lt' => $today]] + $own]);
            $dueToday = $orm->lead->count(['where' => ['status' => ['in' => LeadRules::OPEN_STATUSES], 'nextFollowUpAt' => ['gte' => $today, 'lt' => Accounting::addDays($today, 1)]] + $own]);
            return ['counts' => $counts, 'total' => array_sum($counts), 'overdue' => $overdue, 'dueToday' => $dueToday];
        }, ['perm' => $read]);

        $r->get('/leads/duplicates', function (Request $req) {
            $orm = App::orm();
            $digits = LeadRules::normalizePhone($req->query['phone']);
            if (strlen($digits) < 7) return ['leads' => [], 'customers' => []];
            $excludeId = $req->query['excludeId'] ?? null;
            $leads = $orm->lead->findMany([
                'where' => ['phoneNormalized' => $digits] + ($excludeId ? ['id' => ['not' => $excludeId]] : []),
                'take' => 10, 'orderBy' => ['createdAt' => 'desc'],
                'select' => ['id' => true, 'reference' => true, 'contactName' => true, 'status' => true, 'assignedTo' => self::user()],
            ]);
            $contacts = $orm->customerContact->findMany([
                'where' => ['phone' => ['endsWith' => substr($digits, -7)]], 'take' => 20,
                'select' => ['phone' => true, 'customer' => ['select' => ['id' => true, 'code' => true, 'name' => true]]],
            ]);
            $customers = [];
            foreach ($contacts as $c) {
                if (LeadRules::normalizePhone($c['phone']) === $digits) $customers[$c['customer']['id']] = $c['customer'];
            }
            return ['leads' => $leads, 'customers' => array_values($customers)];
        }, ['perm' => $read, 'query' => ['phone' => 'req|string|min:4|max:40', 'excludeId' => 'opt|uuid']]);

        $r->get('/leads/:id', function (Request $req) {
            $lead = App::orm()->lead->findUnique([
                'where' => ['id' => $req->param('id')],
                'include' => self::leadInclude() + [
                    'createdBy' => self::user(),
                    'branch' => self::branchSel(),
                    'activities' => ['orderBy' => ['occurredAt' => 'desc'], 'take' => 100, 'include' => ['user' => self::user()]],
                    'quotes' => [
                        'orderBy' => ['createdAt' => 'desc'],
                        'select' => ['id' => true, 'reference' => true, 'status' => true, 'total' => true, 'createdAt' => true],
                    ],
                ],
            ]);
            return $lead ?? throw HttpException::notFound('Lead not found');
        }, ['perm' => $read]);

        $r->post('/leads', function (Request $req) {
            $dto = $req->body;
            $user = $req->user;
            $attr = self::resolveAttribution($dto['source'], $dto['campaignId'] ?? null, $dto['adId'] ?? null);
            $manageAll = self::manageAll($user);
            $assignedToId = $dto['assignedToId'] ?? null;
            if ($assignedToId && $assignedToId !== $user['sub']) {
                if (!$manageAll) throw HttpException::forbidden('Only a manager assigns leads to others');
                self::assertAssignee($assignedToId);
            }
            if (!$assignedToId && !$manageAll) $assignedToId = $user['sub'];
            $rest = array_diff_key($dto, array_flip(['estimatedValue', 'nextFollowUpAt']));
            return App::reference()->withReference('lead', fn (string $reference) => App::orm()->lead->create([
                'data' => array_merge($rest, $attr, [
                    'reference' => $reference,
                    'phone' => trim($dto['phone']),
                    'phoneNormalized' => LeadRules::normalizePhone($dto['phone']),
                    'assignedToId' => $assignedToId,
                    'createdById' => $user['sub'],
                    'estimatedValue' => ($dto['estimatedValue'] ?? null) !== null ? Dec::norm($dto['estimatedValue']) : null,
                    'nextFollowUpAt' => !empty($dto['nextFollowUpAt']) ? self::date($dto['nextFollowUpAt']) : null,
                ]),
                'include' => self::leadInclude(),
            ]));
        }, ['perm' => $write, 'body' => self::leadRules()]);

        $r->patch('/leads/:id', function (Request $req) {
            $id = $req->param('id');
            $dto = $req->body;
            $lead = self::loadLead($id);
            self::assertCanModify($lead, $req->user);
            $rest = array_diff_key($dto, array_flip(['estimatedValue', 'nextFollowUpAt', 'assignedToId', 'phone']));
            $attr = [];
            if (array_key_exists('source', $dto) || array_key_exists('campaignId', $dto) || array_key_exists('adId', $dto)) {
                $attr = self::resolveAttribution(
                    $dto['source'] ?? $lead['source'],
                    array_key_exists('campaignId', $dto) ? $dto['campaignId'] : $lead['campaignId'],
                    array_key_exists('adId', $dto) ? $dto['adId'] : $lead['adId'],
                );
            }
            $data = array_merge($rest, $attr);
            if (!empty($dto['phone'])) {
                $data['phone'] = trim($dto['phone']);
                $data['phoneNormalized'] = LeadRules::normalizePhone($dto['phone']);
            }
            if (array_key_exists('estimatedValue', $dto)) $data['estimatedValue'] = $dto['estimatedValue'] !== null ? Dec::norm($dto['estimatedValue']) : null;
            if (array_key_exists('nextFollowUpAt', $dto)) $data['nextFollowUpAt'] = !empty($dto['nextFollowUpAt']) ? self::date($dto['nextFollowUpAt']) : null;
            return App::orm()->lead->update(['where' => ['id' => $id], 'data' => $data, 'include' => self::leadInclude()]);
        }, ['perm' => $write, 'body' => self::optional(self::leadRules())]);

        $r->patch('/leads/:id/status', function (Request $req) {
            $id = $req->param('id');
            $dto = $req->body;
            $user = $req->user;
            $lead = self::loadLead($id);
            self::assertCanModify($lead, $user);
            $to = $dto['status'];
            if ($to === $lead['status']) throw HttpException::badRequest("The lead is already $to");
            if (!in_array($to, LeadRules::TRANSITIONS[$lead['status']], true)) {
                throw HttpException::badRequest("A {$lead['status']} lead cannot be moved to $to");
            }
            if ($to === 'WON' && !$lead['customerId']) throw HttpException::badRequest('Convert the lead to a customer before marking it won');
            if ($to === 'LOST' && empty($dto['lostReason'])) throw HttpException::badRequest('Say why the lead was lost');
            $reopening = $lead['status'] === 'LOST';
            return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user, $lead, $to, $reopening) {
                $data = ['status' => $to] + LeadRules::stageStamps($lead, $to);
                if ($to === 'LOST') $data += ['lostReason' => $dto['lostReason'], 'lostNote' => $dto['note'] ?? null];
                if ($reopening) $data = ['lostReason' => null, 'lostNote' => null, 'lostAt' => null] + $data;
                $updated = $tx->lead->update(['where' => ['id' => $id], 'data' => $data, 'include' => self::leadInclude()]);
                $tx->marketingActivity->create(['data' => [
                    'kind' => 'STATUS_CHANGE', 'userId' => $user['sub'], 'leadId' => $id, 'customerId' => $lead['customerId'],
                    'occurredAt' => Orm::now(), 'fromStatus' => $lead['status'], 'toStatus' => $to, 'notes' => $dto['note'] ?? null,
                ]]);
                return $updated;
            });
        }, ['perm' => $write, 'body' => [
            'status' => 'req|enum:LeadStatus', 'lostReason' => 'opt|enum:LeadLostReason', 'note' => 'opt|string|max:2000',
        ]]);

        $r->patch('/leads/:id/assign', function (Request $req) {
            $id = $req->param('id');
            $dto = $req->body;
            $user = $req->user;
            $lead = self::loadLead($id);
            if (!self::manageAll($user) && ($lead['assignedToId'] || $dto['assignedToId'] !== $user['sub'])) {
                throw HttpException::forbidden('Only a manager reassigns leads; you can claim an unassigned one');
            }
            self::assertAssignee($dto['assignedToId']);
            return App::orm()->lead->update(['where' => ['id' => $id], 'data' => ['assignedToId' => $dto['assignedToId']], 'include' => self::leadInclude()]);
        }, ['perm' => $write, 'body' => ['assignedToId' => 'req|uuid']]);

        $r->post('/leads/:id/activities', function (Request $req) {
            $id = $req->param('id');
            $dto = $req->body;
            $user = $req->user;
            $lead = self::loadLead($id);
            self::assertCanModify($lead, $user);
            self::assertActivity($dto);
            $contact = $lead['status'] === 'NEW' && in_array($dto['kind'], LeadRules::CONTACT_KINDS, true);
            return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user, $lead, $contact) {
                $activity = $tx->marketingActivity->create(['data' => array_merge(self::activityData($dto, $user['sub']), [
                    'leadId' => $id, 'customerId' => $lead['customerId'], 'campaignId' => $dto['campaignId'] ?? $lead['campaignId'],
                ])]);
                if ($contact || array_key_exists('nextFollowUpAt', $dto)) {
                    $data = [];
                    if ($contact) $data = ['status' => 'CONTACTED'] + LeadRules::stageStamps($lead, 'CONTACTED');
                    if (array_key_exists('nextFollowUpAt', $dto)) $data['nextFollowUpAt'] = !empty($dto['nextFollowUpAt']) ? self::date($dto['nextFollowUpAt']) : null;
                    $tx->lead->update(['where' => ['id' => $id], 'data' => $data]);
                }
                if ($contact) {
                    $tx->marketingActivity->create(['data' => [
                        'kind' => 'STATUS_CHANGE', 'userId' => $user['sub'], 'leadId' => $id, 'customerId' => $lead['customerId'],
                        'occurredAt' => Orm::now(), 'fromStatus' => 'NEW', 'toStatus' => 'CONTACTED',
                    ]]);
                }
                return $activity;
            });
        }, ['perm' => $write, 'body' => self::activityRules()]);

        $r->post('/leads/:id/convert', function (Request $req) {
            $id = $req->param('id');
            $dto = $req->body;
            $user = $req->user;
            $orm = App::orm();
            $lead = self::loadLead($id);
            self::assertCanModify($lead, $user);
            if ($lead['customerId']) throw HttpException::conflict('This lead is already a customer');
            if ($lead['status'] === 'LOST') throw HttpException::badRequest('Reopen a lost lead before converting it');
            $hasCustomer = !empty($dto['customer']);
            if (empty($dto['customerId']) && !$hasCustomer) throw HttpException::badRequest('Choose an existing customer or describe the new one');
            if (!empty($dto['customerId']) && $hasCustomer) throw HttpException::badRequest('Either link an existing customer or create one, not both');
            $qualify = in_array($lead['status'], ['NEW', 'CONTACTED'], true);

            $finish = function (Orm $tx, string $customerId) use ($id, $lead, $user, $qualify): array {
                $data = ['customerId' => $customerId, 'convertedAt' => Orm::now()];
                if ($qualify) $data += ['status' => 'QUALIFIED'] + LeadRules::stageStamps($lead, 'QUALIFIED');
                $updated = $tx->lead->update(['where' => ['id' => $id], 'data' => $data, 'include' => self::leadInclude()]);
                $tx->marketingActivity->create(['data' => [
                    'kind' => 'STATUS_CHANGE', 'userId' => $user['sub'], 'leadId' => $id, 'customerId' => $customerId,
                    'occurredAt' => Orm::now(), 'fromStatus' => $lead['status'], 'toStatus' => $qualify ? 'QUALIFIED' : $lead['status'],
                    'notes' => 'Converted to customer',
                ]]);
                return $updated;
            };

            if (!empty($dto['customerId'])) {
                $customer = $orm->customer->findUnique(['where' => ['id' => $dto['customerId']], 'select' => ['id' => true, 'code' => true, 'name' => true]]);
                if (!$customer) throw HttpException::notFound('Customer not found');
                $updated = $orm->transaction(fn (Orm $tx) => $finish($tx, $customer['id']));
                return ['lead' => $updated, 'customer' => $customer];
            }

            $input = $dto['customer'];
            $site = $dto['site'] ?? null;
            return App::reference()->withReference('customer', fn (string $code) => $orm->transaction(function (Orm $tx) use ($code, $input, $site, $lead, $finish) {
                $data = ['code' => $code, 'name' => $input['name'], 'type' => $input['type']];
                if (array_key_exists('taxNumber', $input)) $data['taxNumber'] = $input['taxNumber'];
                $data['contacts'] = ['create' => [[
                    'name' => $lead['contactName'], 'phone' => $lead['phone'], 'email' => $lead['email'], 'isPrimary' => true,
                ]]];
                if ($site) {
                    $data['sites'] = ['create' => [[
                        'name' => $site['name'], 'address' => $site['address'], 'city' => $site['city'],
                        'facilityType' => $site['facilityType'] ?? $lead['facilityType'],
                        'branchId' => $site['branchId'] ?? $lead['branchId'],
                    ]]];
                }
                $customer = $tx->customer->create(['data' => $data, 'select' => ['id' => true, 'code' => true, 'name' => true]]);
                $updated = $finish($tx, $customer['id']);
                return ['lead' => $updated, 'customer' => $customer];
            }));
        }, ['perm' => $write, 'body' => [
            'customerId' => 'opt|uuid',
            'customer' => ['opt|obj', 'fields' => ['name' => 'req|string|min:2|max:191', 'type' => 'req|enum:CustomerType', 'taxNumber' => 'opt|string|max:191']],
            'site' => ['opt|obj', 'fields' => [
                'name' => 'req|string|min:2|max:191', 'address' => 'req|string|min:3|max:191', 'city' => 'req|string|min:2|max:191',
                'facilityType' => 'opt|enum:FacilityType', 'branchId' => 'opt|uuid',
            ]],
        ]]);

        $r->delete('/leads/:id', function (Request $req) {
            $id = $req->param('id');
            $orm = App::orm();
            $lead = $orm->lead->findUnique(['where' => ['id' => $id], 'include' => ['_count' => ['select' => ['quotes' => true]]]]);
            if (!$lead) throw HttpException::notFound('Lead not found');
            if ($lead['_count']['quotes'] > 0) throw HttpException::badRequest('This lead has quotes; mark it lost (duplicate) instead');
            $orm->lead->delete(['where' => ['id' => $id]]);
            return ['success' => true];
        }, ['perm' => ['leads.delete']]);
    }
}
