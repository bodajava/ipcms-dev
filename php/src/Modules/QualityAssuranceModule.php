<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Kernel;
use Ipcms\Orm\Orm;
use Ipcms\Support\Accounting;
use Ipcms\Support\Page;
use Ipcms\Support\QaScoring;
use Ipcms\Support\ReportWindow;

/**
 * The Inspection & QA department (quality-assurance/*): scored audits of
 * completed work, the non-conformance register, corrective and preventive
 * actions with owners and verification, and the department's KPIs. Served
 * under /quality, next to the incidents and checklists of QualityModule.
 */
final class QualityAssuranceModule
{
    private const CLOSED_NCR = ['CLOSED', 'CANCELLED'];
    private const FINISHED_ACTION = ['VERIFIED', 'CANCELLED'];
    private const AUDITED = ['APPROVED', 'CLOSED'];
    private const DAY = 86400.0;

    private static function user(): array
    {
        return ['select' => ['id' => true, 'fullName' => true]];
    }

    private static function auditListInclude(): array
    {
        return [
            'template' => ['select' => ['id' => true, 'code' => true, 'nameEn' => true, 'nameAr' => true]],
            'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
            'workOrder' => ['select' => ['id' => true, 'reference' => true]],
            'auditor' => self::user(),
            'auditee' => self::user(),
            '_count' => ['select' => ['nonConformances' => true]],
        ];
    }

    private static function ncrInclude(): array
    {
        return [
            'site' => ['select' => ['id' => true, 'name' => true]],
            'owner' => self::user(),
            'raisedBy' => self::user(),
            'audit' => ['select' => ['id' => true, 'reference' => true]],
            'workOrder' => ['select' => ['id' => true, 'reference' => true]],
            'complaint' => ['select' => ['id' => true, 'reference' => true, 'subject' => true]],
            'incident' => ['select' => ['id' => true, 'reference' => true, 'kind' => true]],
            '_count' => ['select' => ['actions' => true]],
        ];
    }

    private static function actionInclude(): array
    {
        return [
            'owner' => self::user(),
            'verifiedBy' => self::user(),
            'nonConformance' => ['select' => ['id' => true, 'reference' => true, 'title' => true, 'status' => true]],
            'retreatmentVisit' => ['select' => ['id' => true, 'reference' => true]],
        ];
    }

    /** JSON object even when empty (Object.fromEntries). */
    private static function obj(array $a): array|\stdClass
    {
        return $a === [] ? new \stdClass() : $a;
    }

    private static function strings(mixed $v): array
    {
        return is_array($v) ? array_values($v) : [];
    }

    private static function date(?string $iso): \DateTimeImmutable
    {
        return Accounting::parse($iso) ?? throw HttpException::badRequest('Invalid date');
    }

    private static function manages(Request $req, string $key): bool
    {
        return App::permissions()->has($req->user, $key);
    }

    private static function assertActiveUser(string $id): void
    {
        $u = App::orm()->user->findUnique(['where' => ['id' => $id]]);
        if (!$u || !$u['isActive']) throw HttpException::badRequest('No such active user');
    }

    // ======================================================================
    // Audits
    // ======================================================================

    private static function listAudits(Request $req): array
    {
        $p = Page::from($req->query);
        $q = $req->query;
        $where = [];
        if (!empty($q['status'])) $where['status'] = $q['status'];
        if (!empty($q['kind'])) $where['kind'] = $q['kind'];
        if (!empty($q['auditorId'])) $where['auditorId'] = $q['auditorId'];
        if (!empty($q['auditeeId'])) $where['auditeeId'] = $q['auditeeId'];
        if (($q['mine'] ?? null) === 'true') $where['auditorId'] = $req->user['sub'];
        if ($p->q !== null) {
            $where['OR'] = [
                ['reference' => ['contains' => $p->q]],
                ['site' => ['is' => ['name' => ['contains' => $p->q]]]],
                ['workOrder' => ['is' => ['reference' => ['contains' => $p->q]]]],
            ];
        }
        $orm = App::orm();
        $items = $orm->qualityAudit->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize,
            'orderBy' => [['scheduledAt' => 'desc'], ['createdAt' => 'desc']], 'include' => self::auditListInclude(),
        ]);
        return $p->envelope($items, $orm->qualityAudit->count(['where' => $where]));
    }

    private static function findAudit(string $id): array
    {
        $audit = App::orm()->qualityAudit->findUnique([
            'where' => ['id' => $id],
            'include' => array_merge(self::auditListInclude(), [
                'template' => ['include' => ['items' => ['orderBy' => ['order' => 'asc']]]],
                'branch' => ['select' => ['id' => true, 'nameAr' => true, 'nameEn' => true]],
                'answers' => ['include' => ['item' => true]],
                'nonConformances' => ['select' => ['id' => true, 'reference' => true, 'title' => true, 'status' => true, 'severity' => true]],
            ]),
        ]);
        if (!$audit) throw HttpException::notFound('Audit not found');
        $storage = App::storage();
        $answers = $audit['answers'];
        usort($answers, fn ($a, $b) => $a['item']['order'] <=> $b['item']['order']);
        $audit['photoUrls'] = $storage->resolveUrls(self::strings($audit['photoUrls']));
        $audit['answers'] = array_map(function ($a) use ($storage) {
            $a['photoUrls'] = $storage->resolveUrls(self::strings($a['photoUrls']));
            return $a;
        }, $answers);
        return $audit;
    }

    /** Completed jobs no audit has covered, riskiest first. */
    private static function candidates(Request $req): array
    {
        $orm = App::orm();
        $days = $req->query['days'] ?? 14;
        $limit = $req->query['limit'] ?? 20;
        $since = Orm::now()->modify("-$days days");
        $orders = $orm->workOrder->findMany([
            'where' => ['status' => ['in' => self::AUDITED], 'completedAt' => ['gte' => $since], 'qualityAudits' => ['none' => []]],
            'orderBy' => ['completedAt' => 'desc'],
            'take' => 200,
            'select' => [
                'id' => true, 'reference' => true, 'completedAt' => true, 'reviewedById' => true,
                'visit' => ['select' => [
                    'kind' => true, 'siteId' => true, 'technicianId' => true,
                    'technician' => self::user(),
                    'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
                ]],
                'observations' => ['where' => ['severity' => ['in' => ['HIGH', 'CRITICAL']]], 'select' => ['id' => true]],
            ],
        ]);
        $siteIds = array_values(array_unique(array_map(fn ($o) => $o['visit']['siteId'], $orders)));
        $techIds = array_values(array_unique(array_filter(array_map(fn ($o) => $o['visit']['technicianId'], $orders))));
        $complaints = $siteIds ? $orm->complaint->groupBy([
            'by' => ['siteId'],
            'where' => ['siteId' => ['in' => $siteIds], 'status' => ['notIn' => ['RESOLVED', 'CLOSED']]],
            '_count' => ['_all' => true],
        ]) : [];
        $audited = $techIds ? $orm->qualityAudit->groupBy([
            'by' => ['auditeeId'],
            'where' => ['auditeeId' => ['in' => $techIds], 'createdAt' => ['gte' => Orm::now()->modify('-90 days')], 'status' => ['not' => 'CANCELLED']],
            '_count' => ['_all' => true],
        ]) : [];
        $openComplaints = [];
        foreach ($complaints as $c) $openComplaints[$c['siteId']] = $c['_count']['_all'];
        $auditsOf = [];
        foreach ($audited as $a) $auditsOf[$a['auditeeId']] = $a['_count']['_all'];

        $rows = [];
        foreach ($orders as $o) {
            $retreatment = $o['visit']['kind'] === 'RE_TREATMENT';
            $severe = count($o['observations']);
            $complaintsOpen = $openComplaints[$o['visit']['siteId']] ?? 0;
            $techAudits = $o['visit']['technicianId'] ? ($auditsOf[$o['visit']['technicianId']] ?? 0) : 0;
            $reasons = array_merge(
                $retreatment ? ['RETREATMENT'] : [],
                $severe ? ['SEVERE_FINDINGS'] : [],
                $complaintsOpen ? ['OPEN_COMPLAINTS'] : [],
                $techAudits === 0 ? ['NEVER_AUDITED'] : [],
            );
            $rows[] = [
                'workOrderId' => $o['id'],
                'reference' => $o['reference'],
                'completedAt' => $o['completedAt'],
                'site' => $o['visit']['site'],
                'technician' => $o['visit']['technician'],
                'retreatment' => $retreatment,
                'severeFindings' => $severe,
                'openComplaints' => $complaintsOpen,
                'technicianAudits90d' => $techAudits,
                'reasons' => $reasons,
                'risk' => ($retreatment ? 1000 : 0) + min($severe, 9) * 100 + min($complaintsOpen, 9) * 10 + max(0, 9 - $techAudits),
            ];
        }
        usort($rows, fn ($a, $b) => $b['risk'] <=> $a['risk']);
        return array_slice($rows, 0, $limit);
    }

    private static function createAudit(Request $req): array
    {
        $dto = $req->body;
        $orm = App::orm();
        $template = $orm->checklistTemplate->findUnique(['where' => ['id' => $dto['templateId']]]);
        if (!$template || !$template['isActive']) throw HttpException::badRequest('Choose an active checklist');
        if ($template['purpose'] !== 'QA_AUDIT') throw HttpException::badRequest('Audits use a QA audit checklist');
        $scheduledAt = self::date($dto['scheduledAt']);

        $user = $req->user;
        $manages = self::manages($req, 'quality.manageAudits');
        $auditorId = $dto['auditorId'] ?? $user['sub'];
        if ($auditorId !== $user['sub'] && !$manages) throw HttpException::forbidden('Only a quality manager plans audits for someone else');

        $siteId = $dto['siteId'] ?? null;
        $branchId = $dto['branchId'] ?? null;
        $auditeeId = $dto['auditeeId'] ?? null;
        $reviewerId = null;
        if ($dto['kind'] === 'WORK_ORDER') {
            if (empty($dto['workOrderId'])) throw HttpException::badRequest('Choose the job to audit');
            $wo = $orm->workOrder->findUnique(['where' => ['id' => $dto['workOrderId']], 'include' => ['visit' => ['include' => ['site' => true]]]]);
            if (!$wo) throw HttpException::notFound('Work order not found');
            if (!in_array($wo['status'], self::AUDITED, true)) throw HttpException::badRequest('Only a job that has been reviewed and approved can be audited');
            $siteId = $wo['visit']['siteId'];
            $branchId = $wo['visit']['site']['branchId'];
            $auditeeId = $wo['visit']['technicianId'];
            $reviewerId = $wo['reviewedById'];
        } elseif ($dto['kind'] === 'SITE') {
            if (!$siteId) throw HttpException::badRequest('Choose the site to audit');
            $site = $orm->site->findUnique(['where' => ['id' => $siteId]]);
            if (!$site) throw HttpException::notFound('Site not found');
            $branchId = $branchId ?? $site['branchId'];
        }

        // Independence: nobody audits their own work or their own sign-off.
        if (($auditorId === $auditeeId || $auditorId === $reviewerId) && $user['role'] !== 'SENIOR_MANAGEMENT') {
            throw HttpException::badRequest('The auditor must be independent of the work: not the technician and not its reviewer');
        }
        if ($auditorId !== $user['sub']) {
            $auditor = $orm->user->findUnique(['where' => ['id' => $auditorId], 'include' => ['role' => true]]);
            if (!$auditor || !$auditor['isActive']) throw HttpException::badRequest('No such active user');
            if (!App::permissions()->has(['sub' => $auditor['id'], 'role' => $auditor['role']['name']], 'quality.audit')) {
                throw HttpException::badRequest('That person cannot audit');
            }
        }

        return App::reference()->withReference('qualityAudit', fn (string $reference) => $orm->qualityAudit->create([
            'data' => [
                'reference' => $reference,
                'kind' => $dto['kind'],
                'templateId' => $template['id'],
                'workOrderId' => $dto['kind'] === 'WORK_ORDER' ? $dto['workOrderId'] : null,
                'siteId' => $siteId,
                'branchId' => $branchId,
                'auditorId' => $auditorId,
                'auditeeId' => $auditeeId,
                'scheduledAt' => $scheduledAt,
                'passMark' => $template['passMark'],
            ],
            'include' => self::auditListInclude(),
        ]));
    }

    private static function loadForWork(Request $req, string $id): array
    {
        $audit = App::orm()->qualityAudit->findUnique(['where' => ['id' => $id], 'include' => ['template' => ['include' => ['items' => true]]]]);
        if (!$audit) throw HttpException::notFound('Audit not found');
        if ($audit['auditorId'] !== $req->user['sub'] && !self::manages($req, 'quality.manageAudits')) {
            throw HttpException::forbidden('Only the assigned auditor can do this');
        }
        return $audit;
    }

    private static function startAudit(Request $req): array
    {
        $id = $req->param('id');
        $audit = self::loadForWork($req, $id);
        if ($audit['status'] !== 'PLANNED') throw HttpException::badRequest('Only a planned audit can be started');
        return App::orm()->qualityAudit->update(['where' => ['id' => $id], 'data' => ['status' => 'IN_PROGRESS', 'startedAt' => Orm::now()]]);
    }

    private static function submitAudit(Request $req): array
    {
        $id = $req->param('id');
        $dto = $req->body;
        $orm = App::orm();
        $audit = self::loadForWork($req, $id);
        if ($audit['status'] !== 'PLANNED' && $audit['status'] !== 'IN_PROGRESS') {
            throw HttpException::badRequest('This audit is closed; its results cannot change');
        }
        $items = $audit['template']['items'];
        $answers = $dto['answers'];
        QaScoring::assertAllAnswered($items, $answers);
        ['score' => $score, 'criticalFailures' => $criticalFailures, 'failures' => $failures] = QaScoring::scoreAudit($items, $answers);
        $outcome = QaScoring::outcomeFor($score, (int)$audit['passMark'], $criticalFailures, $failures);
        $now = Orm::now();

        $updated = $orm->transaction(function (Orm $tx) use ($id, $audit, $now, $score, $outcome, $criticalFailures, $dto, $answers) {
            $flipped = $tx->qualityAudit->updateMany([
                'where' => ['id' => $id, 'status' => ['in' => ['PLANNED', 'IN_PROGRESS']]],
                'data' => [
                    'status' => 'COMPLETED',
                    'startedAt' => $audit['startedAt'] ?? $now,
                    'completedAt' => $now,
                    'scorePercent' => $score,
                    'outcome' => $outcome,
                    'criticalFailures' => $criticalFailures,
                    'summary' => $dto['summary'] ?? null,
                    'customerRating' => $dto['customerRating'] ?? null,
                    'photoUrls' => $dto['photoUrls'] ?? [],
                ],
            ]);
            if ($flipped['count'] === 0) throw HttpException::badRequest('This audit was just submitted');
            $tx->qualityAuditAnswer->createMany(['data' => array_map(fn ($a) => [
                'auditId' => $id, 'itemId' => $a['itemId'], 'result' => $a['result'],
                'note' => $a['note'] ?? null, 'photoUrls' => $a['photoUrls'] ?? [],
            ], $answers)]);
            return $tx->qualityAudit->findUnique(['where' => ['id' => $id]]);
        });

        // NCRs are raised one by one after the commit: their references are counted per year.
        $byId = [];
        foreach ($items as $i) $byId[$i['id']] = $i;
        $raised = [];
        foreach ($answers as $a) {
            if ($a['result'] !== 'FAIL') continue;
            $item = $byId[$a['itemId']] ?? null;
            if (!$item || !($item['isCritical'] || !empty($a['raiseNcr']))) continue;
            try {
                $raised[] = App::reference()->withReference('nonConformance', fn (string $reference) => $orm->nonConformance->create([
                    'data' => [
                        'reference' => $reference,
                        'source' => 'AUDIT',
                        'severity' => $item['isCritical'] ? 'HIGH' : 'MEDIUM',
                        'title' => mb_substr($item['promptEn'], 0, 191),
                        'description' => implode("\n\n", array_filter([
                            "{$audit['reference']}: {$item['promptEn']} / {$item['promptAr']}",
                            $a['note'] ?? null,
                        ], fn ($s) => $s !== null && $s !== '')) ?: $item['promptEn'],
                        'auditId' => $id,
                        'checklistItemId' => $item['id'],
                        'workOrderId' => $audit['workOrderId'],
                        'siteId' => $audit['siteId'],
                        'raisedById' => $req->user['sub'],
                    ],
                    'select' => ['id' => true, 'reference' => true],
                ]));
            } catch (\Throwable $e) {
                // The audit itself is recorded; a missing NCR can be raised by hand.
                Kernel::log($e);
            }
        }
        return ['audit' => $updated, 'score' => $score, 'outcome' => $outcome, 'criticalFailures' => $criticalFailures, 'raisedNcrs' => $raised];
    }

    private static function cancelAudit(Request $req): array
    {
        $orm = App::orm();
        $id = $req->param('id');
        $audit = $orm->qualityAudit->findUnique(['where' => ['id' => $id]]);
        if (!$audit) throw HttpException::notFound('Audit not found');
        if ($audit['status'] === 'COMPLETED' || $audit['status'] === 'CANCELLED') throw HttpException::badRequest('This audit is already closed');
        return $orm->qualityAudit->update(['where' => ['id' => $id], 'data' => ['status' => 'CANCELLED', 'cancelReason' => $req->body['reason']]]);
    }

    // ======================================================================
    // Non-conformances
    // ======================================================================

    /** Where an NCR stands follows from its actions (ncrStatusFor). */
    public static function ncrStatusFor(array $actions): string
    {
        $live = array_values(array_filter($actions, fn ($a) => $a['status'] !== 'CANCELLED'));
        if (!$live) return 'OPEN';
        foreach ($live as $a) if ($a['status'] !== 'DONE' && $a['status'] !== 'VERIFIED') return 'ACTION_PLANNED';
        return 'VERIFICATION';
    }

    private static function sync(Orm $tx, string $ncrId): void
    {
        $ncr = $tx->nonConformance->findUnique(['where' => ['id' => $ncrId], 'include' => ['actions' => ['select' => ['status' => true]]]]);
        if (!$ncr || in_array($ncr['status'], self::CLOSED_NCR, true)) return;
        $status = self::ncrStatusFor($ncr['actions']);
        if ($status !== $ncr['status']) $tx->nonConformance->update(['where' => ['id' => $ncrId], 'data' => ['status' => $status]]);
    }

    private static function listNcrs(Request $req): array
    {
        $p = Page::from($req->query);
        $q = $req->query;
        $today = Accounting::date();
        $where = [];
        if (!empty($q['status'])) $where['status'] = $q['status'];
        if (!empty($q['source'])) $where['source'] = $q['source'];
        if (!empty($q['severity'])) $where['severity'] = $q['severity'];
        if (!empty($q['ownerId'])) $where['ownerId'] = $q['ownerId'];
        if (!empty($q['siteId'])) $where['siteId'] = $q['siteId'];
        if (($q['open'] ?? null) === 'true') $where['status'] = ['notIn' => self::CLOSED_NCR];
        if (($q['overdue'] ?? null) === 'true') {
            $where['status'] = ['notIn' => self::CLOSED_NCR];
            $where['dueDate'] = ['lt' => $today];
        }
        if ($p->q !== null) $where['OR'] = [['reference' => ['contains' => $p->q]], ['title' => ['contains' => $p->q]]];
        $orm = App::orm();
        $items = $orm->nonConformance->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['createdAt' => 'desc'], 'include' => self::ncrInclude(),
        ]);
        return $p->envelope($items, $orm->nonConformance->count(['where' => $where]));
    }

    private static function findNcr(string $id): array
    {
        $ncr = App::orm()->nonConformance->findUnique([
            'where' => ['id' => $id],
            'include' => array_merge(self::ncrInclude(), [
                'closedBy' => self::user(),
                'checklistItem' => ['select' => ['id' => true, 'promptEn' => true, 'promptAr' => true]],
                'actions' => [
                    'orderBy' => ['createdAt' => 'asc'],
                    'include' => ['owner' => self::user(), 'verifiedBy' => self::user(), 'retreatmentVisit' => ['select' => ['id' => true, 'reference' => true]]],
                ],
            ]),
        ]);
        if (!$ncr) throw HttpException::notFound('Non-conformance not found');
        $storage = App::storage();
        $blockers = in_array($ncr['status'], self::CLOSED_NCR, true) ? [] : QaScoring::ncrCloseBlockers($ncr, $ncr['actions']);
        $ncr['actions'] = array_map(function ($a) use ($storage) {
            $a['evidenceUrls'] = $storage->resolveUrls(self::strings($a['evidenceUrls']));
            return $a;
        }, $ncr['actions']);
        $ncr['closeBlockers'] = $blockers;
        return $ncr;
    }

    private static function loadNcr(string $id): array
    {
        return App::orm()->nonConformance->findUnique(['where' => ['id' => $id]]) ?? throw HttpException::notFound('Non-conformance not found');
    }

    private static function createNcr(Request $req): array
    {
        $dto = $req->body;
        $orm = App::orm();
        $siteId = $dto['siteId'] ?? null;
        $workOrderId = $dto['workOrderId'] ?? null;
        switch ($dto['source']) {
            case 'AUDIT':
                throw HttpException::badRequest('Audit non-conformances are raised by submitting the audit');
            case 'COMPLAINT':
                if (empty($dto['complaintId'])) throw HttpException::badRequest('Choose the complaint');
                $c = $orm->complaint->findUnique(['where' => ['id' => $dto['complaintId']]]);
                if (!$c) throw HttpException::notFound('Complaint not found');
                $siteId = $siteId ?? $c['siteId'];
                break;
            case 'INCIDENT':
                if (empty($dto['incidentId'])) throw HttpException::badRequest('Choose the incident');
                $i = $orm->safetyIncident->findUnique(['where' => ['id' => $dto['incidentId']]]);
                if (!$i) throw HttpException::notFound('Incident not found');
                $siteId = $siteId ?? $i['siteId'];
                break;
            case 'WORK_ORDER_REVIEW':
                if (empty($dto['workOrderId'])) throw HttpException::badRequest('Choose the work order');
                $wo = $orm->workOrder->findUnique(['where' => ['id' => $dto['workOrderId']], 'include' => ['visit' => ['select' => ['siteId' => true]]]]);
                if (!$wo) throw HttpException::notFound('Work order not found');
                $siteId = $siteId ?? $wo['visit']['siteId'];
                $workOrderId = $wo['id'];
                break;
        }
        if (!empty($dto['ownerId'])) self::assertActiveUser($dto['ownerId']);
        return App::reference()->withReference('nonConformance', function (string $reference) use ($orm, $dto, $siteId, $workOrderId, $req) {
            $data = [
                'reference' => $reference,
                'source' => $dto['source'],
                'title' => $dto['title'],
                'description' => $dto['description'],
                'siteId' => $siteId,
                'workOrderId' => $workOrderId,
                'complaintId' => $dto['source'] === 'COMPLAINT' ? $dto['complaintId'] : null,
                'incidentId' => $dto['source'] === 'INCIDENT' ? $dto['incidentId'] : null,
                'ownerId' => $dto['ownerId'] ?? null,
                'dueDate' => !empty($dto['dueDate']) ? self::date($dto['dueDate']) : null,
                'raisedById' => $req->user['sub'],
            ];
            if (!empty($dto['severity'])) $data['severity'] = $dto['severity'];
            return $orm->nonConformance->create(['data' => $data, 'include' => self::ncrInclude()]);
        });
    }

    private static function updateNcr(Request $req): array
    {
        $id = $req->param('id');
        $dto = $req->body;
        $ncr = self::loadNcr($id);
        if (in_array($ncr['status'], self::CLOSED_NCR, true)) throw HttpException::badRequest('This non-conformance is closed');
        if (!self::manages($req, 'quality.manageNcr')) {
            if ($ncr['ownerId'] !== $req->user['sub']) throw HttpException::forbidden('Only QA or the owner can edit this');
            if (array_key_exists('ownerId', $dto) || array_key_exists('dueDate', $dto) || array_key_exists('severity', $dto)) {
                throw HttpException::forbidden('The owner records the root cause; QA sets owner, due date and severity');
            }
        }
        if (!empty($dto['ownerId'])) self::assertActiveUser($dto['ownerId']);
        $data = [];
        if (array_key_exists('ownerId', $dto)) $data['ownerId'] = $dto['ownerId'];
        if (array_key_exists('dueDate', $dto)) $data['dueDate'] = !empty($dto['dueDate']) ? self::date($dto['dueDate']) : null;
        if (!empty($dto['severity'])) $data['severity'] = $dto['severity'];
        if (array_key_exists('rootCause', $dto)) {
            $rc = QaScoring::jsTrim((string)($dto['rootCause'] ?? ''));
            $data['rootCause'] = $rc !== '' ? $rc : null;
        }
        if (!empty($dto['rootCauseCategory'])) $data['rootCauseCategory'] = $dto['rootCauseCategory'];
        return App::orm()->nonConformance->update(['where' => ['id' => $id], 'data' => $data, 'include' => self::ncrInclude()]);
    }

    private static function closeNcr(Request $req): array
    {
        $orm = App::orm();
        $id = $req->param('id');
        $ncr = $orm->nonConformance->findUnique(['where' => ['id' => $id], 'include' => ['actions' => ['select' => ['kind' => true, 'status' => true]]]]);
        if (!$ncr) throw HttpException::notFound('Non-conformance not found');
        if (in_array($ncr['status'], self::CLOSED_NCR, true)) throw HttpException::badRequest('This non-conformance is already closed');
        QaScoring::assertNcrClosable($ncr, $ncr['actions']);
        return $orm->nonConformance->update(['where' => ['id' => $id], 'data' => [
            'status' => 'CLOSED', 'closureNote' => $req->body['closureNote'], 'closedById' => $req->user['sub'], 'closedAt' => Orm::now(),
        ]]);
    }

    private static function cancelNcr(Request $req): array
    {
        $id = $req->param('id');
        $reason = $req->body['reason'];
        $ncr = self::loadNcr($id);
        if (in_array($ncr['status'], self::CLOSED_NCR, true)) throw HttpException::badRequest('This non-conformance is already closed');
        $userId = $req->user['sub'];
        return App::orm()->transaction(function (Orm $tx) use ($id, $reason, $userId) {
            $tx->correctiveAction->updateMany([
                'where' => ['nonConformanceId' => $id, 'status' => ['notIn' => self::FINISHED_ACTION]],
                'data' => ['status' => 'CANCELLED', 'cancelReason' => $reason],
            ]);
            return $tx->nonConformance->update(['where' => ['id' => $id], 'data' => [
                'status' => 'CANCELLED', 'closureNote' => $reason, 'closedById' => $userId, 'closedAt' => Orm::now(),
            ]]);
        });
    }

    // ======================================================================
    // Corrective and preventive actions
    // ======================================================================

    private static function addAction(Request $req): array
    {
        $ncrId = $req->param('id');
        $dto = $req->body;
        $orm = App::orm();
        $ncr = self::loadNcr($ncrId);
        if (in_array($ncr['status'], self::CLOSED_NCR, true)) throw HttpException::badRequest('This non-conformance is closed');
        if ($ncr['ownerId'] !== $req->user['sub'] && !self::manages($req, 'quality.manageNcr')) {
            throw HttpException::forbidden('Only QA or the NCR owner plans actions');
        }
        self::assertActiveUser($dto['ownerId']);
        $due = Accounting::parse($dto['dueDate']);
        if ($due === null || Accounting::date($due) < Accounting::date()) throw HttpException::badRequest('The due date must be today or later');
        if (!empty($dto['retreatmentVisitId'])) {
            $visit = $orm->visit->findUnique(['where' => ['id' => $dto['retreatmentVisitId']]]);
            if (!$visit || $visit['kind'] !== 'RE_TREATMENT' || ($ncr['siteId'] && $visit['siteId'] !== $ncr['siteId'])) {
                throw HttpException::badRequest('Link a re-treatment visit at the same site');
            }
        }
        return App::reference()->withReference('correctiveAction', fn (string $reference) => $orm->transaction(function (Orm $tx) use ($reference, $ncrId, $dto, $due) {
            $action = $tx->correctiveAction->create(['data' => [
                'reference' => $reference,
                'nonConformanceId' => $ncrId,
                'kind' => $dto['kind'],
                'description' => $dto['description'],
                'ownerId' => $dto['ownerId'],
                'dueDate' => $due,
                'retreatmentVisitId' => $dto['retreatmentVisitId'] ?? null,
            ], 'include' => self::actionInclude()]);
            self::sync($tx, $ncrId);
            return $action;
        }));
    }

    private static function listActions(Request $req): array
    {
        $p = Page::from($req->query);
        $q = $req->query;
        // Outside the QA field team, a caller only ever sees their own actions.
        $seeAll = self::manages($req, 'quality.raiseNcr');
        $today = Accounting::date();
        $where = [];
        if (!$seeAll || ($q['mine'] ?? null) === 'true') $where['ownerId'] = $req->user['sub'];
        if (!empty($q['status'])) $where['status'] = $q['status'];
        if (($q['open'] ?? null) === 'true') $where['status'] = ['notIn' => self::FINISHED_ACTION];
        if (($q['overdue'] ?? null) === 'true') {
            $where['status'] = ['in' => ['OPEN', 'IN_PROGRESS']];
            $where['dueDate'] = ['lt' => $today];
        }
        if ($p->q !== null) $where['OR'] = [['reference' => ['contains' => $p->q]], ['description' => ['contains' => $p->q]]];
        $orm = App::orm();
        $items = $orm->correctiveAction->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize,
            'orderBy' => [['dueDate' => 'asc'], ['createdAt' => 'asc']], 'include' => self::actionInclude(),
        ]);
        return $p->envelope($items, $orm->correctiveAction->count(['where' => $where]));
    }

    private static function loadAction(string $id): array
    {
        $action = App::orm()->correctiveAction->findUnique(['where' => ['id' => $id], 'include' => ['nonConformance' => true]]);
        if (!$action) throw HttpException::notFound('Corrective action not found');
        if (in_array($action['nonConformance']['status'], self::CLOSED_NCR, true)) throw HttpException::badRequest('Its non-conformance is closed');
        return $action;
    }

    private static function updateAction(Request $req): array
    {
        $id = $req->param('id');
        $dto = $req->body;
        $action = self::loadAction($id);
        if (in_array($action['status'], self::FINISHED_ACTION, true)) throw HttpException::badRequest('This action is finished');
        if (!empty($dto['ownerId'])) self::assertActiveUser($dto['ownerId']);
        $data = [];
        if (!empty($dto['ownerId'])) $data['ownerId'] = $dto['ownerId'];
        if (!empty($dto['dueDate'])) $data['dueDate'] = self::date($dto['dueDate']);
        if (!empty($dto['description'])) $data['description'] = $dto['description'];
        return App::orm()->correctiveAction->update(['where' => ['id' => $id], 'data' => $data, 'include' => self::actionInclude()]);
    }

    private static function startAction(Request $req): array
    {
        $id = $req->param('id');
        $action = self::loadAction($id);
        if ($action['ownerId'] !== $req->user['sub']) throw HttpException::forbidden('Only the action’s owner can start it');
        if ($action['status'] !== 'OPEN') throw HttpException::badRequest('Only an open action can be started');
        return App::orm()->correctiveAction->update([
            'where' => ['id' => $id], 'data' => ['status' => 'IN_PROGRESS', 'startedAt' => Orm::now()], 'include' => self::actionInclude(),
        ]);
    }

    private static function completeAction(Request $req): array
    {
        $id = $req->param('id');
        $dto = $req->body;
        $action = self::loadAction($id);
        if ($action['ownerId'] !== $req->user['sub'] && !self::manages($req, 'quality.manageNcr')) throw HttpException::forbidden('Only the owner or QA can complete it');
        if ($action['status'] !== 'OPEN' && $action['status'] !== 'IN_PROGRESS') throw HttpException::badRequest('This action is not open');
        $now = Orm::now();
        return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $action, $now) {
            $updated = $tx->correctiveAction->update(['where' => ['id' => $id], 'data' => [
                'status' => 'DONE',
                'startedAt' => $action['startedAt'] ?? $now,
                'completedAt' => $now,
                'completionNote' => $dto['completionNote'],
                'evidenceUrls' => array_merge(self::strings($action['evidenceUrls']), $dto['evidenceUrls'] ?? []),
            ], 'include' => self::actionInclude()]);
            self::sync($tx, $action['nonConformanceId']);
            return $updated;
        });
    }

    private static function verifyAction(Request $req): array
    {
        $id = $req->param('id');
        $dto = $req->body;
        $action = self::loadAction($id);
        if ($action['status'] !== 'DONE') throw HttpException::badRequest('Only a completed action can be verified');
        if ($action['ownerId'] === $req->user['sub']) throw HttpException::forbidden('You cannot verify your own action');
        $now = Orm::now();
        $userId = $req->user['sub'];
        return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $action, $now, $userId) {
            $data = $dto['accepted']
                ? ['status' => 'VERIFIED', 'verifiedById' => $userId, 'verifiedAt' => $now, 'verificationNote' => $dto['note']]
                : ['status' => 'IN_PROGRESS', 'completedAt' => null, 'verificationNote' => $dto['note'], 'reopenedCount' => ['increment' => 1]];
            $updated = $tx->correctiveAction->update(['where' => ['id' => $id], 'data' => $data, 'include' => self::actionInclude()]);
            self::sync($tx, $action['nonConformanceId']);
            return $updated;
        });
    }

    private static function cancelAction(Request $req): array
    {
        $id = $req->param('id');
        $reason = $req->body['reason'];
        $action = self::loadAction($id);
        if (in_array($action['status'], self::FINISHED_ACTION, true)) throw HttpException::badRequest('This action is finished');
        return App::orm()->transaction(function (Orm $tx) use ($id, $reason, $action) {
            $updated = $tx->correctiveAction->update(['where' => ['id' => $id], 'data' => ['status' => 'CANCELLED', 'cancelReason' => $reason], 'include' => self::actionInclude()]);
            self::sync($tx, $action['nonConformanceId']);
            return $updated;
        });
    }

    // ======================================================================
    // KPIs (quality-kpis.service.ts)
    // ======================================================================

    /** A percentage to 1 dp, or null when there is nothing to divide by. */
    private static function rate(int|float $n, int|float $d): int|float|null
    {
        return $d ? ReportWindow::num(floor(($n / $d) * 1000 + 0.5) / 10) : null;
    }

    /** @param list<array{0:\DateTimeInterface,1:\DateTimeInterface}> $pairs */
    private static function avgDays(array $pairs): int|float|null
    {
        if (!$pairs) return null;
        $total = 0.0;
        foreach ($pairs as [$from, $to]) $total += ((float)$to->format('U.u') - (float)$from->format('U.u')) / self::DAY;
        return ReportWindow::num(floor(($total / count($pairs)) * 10 + 0.5) / 10);
    }

    private static function kpis(Request $req): array
    {
        $orm = App::orm();
        $q = $req->query;
        ['start' => $start, 'end' => $end] = ReportWindow::of($q['from'] ?? null, $q['to'] ?? null, 90);
        $window = ['gte' => $start, 'lte' => $end];
        $branch = !empty($q['branchId']) ? ['branchId' => $q['branchId']] : [];
        $now = Orm::now();
        $today = Accounting::date();
        $completedAudits = ['status' => 'COMPLETED', 'completedAt' => $window] + $branch;
        $openAudit = ['in' => ['PLANNED', 'IN_PROGRESS']];
        $openAction = ['OPEN', 'IN_PROGRESS'];

        $scheduled = $orm->qualityAudit->count(['where' => ['scheduledAt' => $window, 'status' => ['not' => 'CANCELLED']] + $branch]);
        $scheduledDone = $orm->qualityAudit->count(['where' => ['scheduledAt' => $window, 'status' => 'COMPLETED'] + $branch]);
        $planned = $orm->qualityAudit->count(['where' => ['status' => $openAudit] + $branch]);
        $completed = $orm->qualityAudit->count(['where' => $completedAudits]);
        $overdueAudits = $orm->qualityAudit->count(['where' => ['status' => $openAudit, 'scheduledAt' => ['lt' => $now]] + $branch]);
        $cancelled = $orm->qualityAudit->count(['where' => ['status' => 'CANCELLED', 'scheduledAt' => $window] + $branch]);
        $scoreAgg = $orm->qualityAudit->aggregate(['where' => $completedAudits, '_avg' => ['scorePercent' => true], '_sum' => ['criticalFailures' => true]]);
        $outcomes = $orm->qualityAudit->groupBy(['by' => ['outcome'], 'where' => $completedAudits, '_count' => ['_all' => true]]);
        $auditedOrders = $orm->qualityAudit->groupBy(['by' => ['workOrderId'], 'where' => [
            'kind' => 'WORK_ORDER', 'status' => 'COMPLETED', 'workOrder' => ['is' => ['completedAt' => $window]],
        ] + $branch]);
        $completedOrders = $orm->workOrder->count(['where' => [
            'completedAt' => $window, 'status' => ['in' => self::AUDITED],
        ] + (!empty($q['branchId']) ? ['visit' => ['is' => ['site' => ['is' => ['branchId' => $q['branchId']]]]]] : [])]);
        $byTech = $orm->qualityAudit->groupBy(['by' => ['auditeeId'], 'where' => $completedAudits + ['auditeeId' => ['not' => null]], '_avg' => ['scorePercent' => true], '_count' => ['_all' => true]]);
        $byTechFails = $orm->qualityAudit->groupBy(['by' => ['auditeeId'], 'where' => $completedAudits + ['auditeeId' => ['not' => null], 'outcome' => 'FAIL'], '_count' => ['_all' => true]]);
        $auditFails = $orm->qualityAuditAnswer->groupBy(['by' => ['itemId'], 'where' => ['result' => 'FAIL', 'audit' => ['is' => $completedAudits]], '_count' => ['_all' => true]]);
        $checklistFails = $orm->workOrderChecklistAnswer->groupBy(['by' => ['itemId'], 'where' => ['result' => 'FAIL', 'answeredAt' => $window], '_count' => ['_all' => true]]);

        $outcomeCount = function (string $o) use ($outcomes) {
            foreach ($outcomes as $r) if ($r['outcome'] === $o) return $r['_count']['_all'];
            return 0;
        };

        // --- NCRs and CAPA ---
        $raised = $orm->nonConformance->count(['where' => ['createdAt' => $window]]);
        $bySource = $orm->nonConformance->groupBy(['by' => ['source'], 'where' => ['createdAt' => $window], '_count' => ['_all' => true]]);
        $openBySeverity = $orm->nonConformance->groupBy(['by' => ['severity'], 'where' => ['status' => ['notIn' => self::CLOSED_NCR]], '_count' => ['_all' => true]]);
        $overdueNcrs = $orm->nonConformance->count(['where' => ['status' => ['notIn' => self::CLOSED_NCR], 'dueDate' => ['lt' => $today]]]);
        $closedNcrs = $orm->nonConformance->findMany(['where' => ['status' => 'CLOSED', 'closedAt' => $window], 'select' => ['createdAt' => true, 'closedAt' => true], 'take' => 2000]);
        $byCategory = $orm->nonConformance->groupBy(['by' => ['rootCauseCategory'], 'where' => ['createdAt' => $window, 'rootCauseCategory' => ['not' => null]], '_count' => ['_all' => true]]);
        $openActions = $orm->correctiveAction->count(['where' => ['status' => ['in' => array_merge($openAction, ['DONE'])]]]);
        $overdueActions = $orm->correctiveAction->findMany(['where' => ['status' => ['in' => $openAction], 'dueDate' => ['lt' => $today]], 'select' => ['dueDate' => true], 'take' => 2000]);
        $completedActions = $orm->correctiveAction->findMany(['where' => ['completedAt' => $window], 'select' => ['completedAt' => true, 'dueDate' => true], 'take' => 5000]);
        $verified = $orm->correctiveAction->count(['where' => ['status' => 'VERIFIED', 'verifiedAt' => $window]]);
        $verifiedFirstTime = $orm->correctiveAction->count(['where' => ['status' => 'VERIFIED', 'verifiedAt' => $window, 'reopenedCount' => 0]]);

        // --- service quality ---
        $visits = $orm->visit->count(['where' => ['status' => 'COMPLETED', 'scheduledAt' => $window]]);
        $complaints = $orm->complaint->count(['where' => ['createdAt' => $window]]);
        $retreatments = $orm->visit->count(['where' => ['kind' => 'RE_TREATMENT', 'status' => ['not' => 'CANCELLED'], 'scheduledAt' => $window]]);
        $incidents = $orm->safetyIncident->count(['where' => ['occurredAt' => $window]]);
        $incidentsByKind = $orm->safetyIncident->groupBy(['by' => ['kind'], 'where' => ['occurredAt' => $window], '_count' => ['_all' => true]]);

        // Names for the per-technician table and the failing items.
        $techIds = array_values(array_filter(array_column($byTech, 'auditeeId')));
        $itemCounts = [];
        foreach (array_merge($auditFails, $checklistFails) as $r) $itemCounts[$r['itemId']] = ($itemCounts[$r['itemId']] ?? 0) + $r['_count']['_all'];
        $entries = [];
        foreach ($itemCounts as $id => $n) $entries[] = [(string)$id, $n];
        usort($entries, fn ($a, $b) => $b[1] <=> $a[1]);
        $topItemIds = array_map(fn ($e) => $e[0], array_slice($entries, 0, 10));
        $techs = $techIds ? $orm->user->findMany(['where' => ['id' => ['in' => $techIds]], 'select' => ['id' => true, 'fullName' => true]]) : [];
        $items = $topItemIds ? $orm->checklistItem->findMany([
            'where' => ['id' => ['in' => $topItemIds]],
            'select' => ['id' => true, 'promptEn' => true, 'promptAr' => true, 'isCritical' => true, 'template' => ['select' => ['code' => true]]],
        ]) : [];

        $onTime = 0;
        foreach ($completedActions as $a) {
            if ($a['completedAt'] && (float)$a['completedAt']->format('U.u') <= (float)$a['dueDate']->format('U.u') + self::DAY - 0.001) $onTime++;
        }

        $techRows = [];
        foreach ($byTech as $r) {
            $tech = null;
            foreach ($techs as $u) if ($u['id'] === $r['auditeeId']) $tech = $u;
            $fails = 0;
            foreach ($byTechFails as $f) if ($f['auditeeId'] === $r['auditeeId']) {
                $fails = $f['_count']['_all'];
                break;
            }
            $techRows[] = [
                'technician' => $tech ?? ['id' => $r['auditeeId'], 'fullName' => '—'],
                'audits' => $r['_count']['_all'],
                'averageScore' => ($r['_avg']['scorePercent'] ?? null) !== null ? ReportWindow::num((float)$r['_avg']['scorePercent']) : null,
                'fails' => $fails,
            ];
        }
        usort($techRows, fn ($a, $b) => $b['audits'] <=> $a['audits']);

        $top = [];
        foreach ($topItemIds as $id) {
            $item = null;
            foreach ($items as $i) if ($i['id'] === $id) $item = $i;
            $top[] = [
                'itemId' => $id,
                'templateCode' => $item['template']['code'] ?? null,
                'promptEn' => $item['promptEn'] ?? '',
                'promptAr' => $item['promptAr'] ?? '',
                'isCritical' => $item['isCritical'] ?? false,
                'failures' => $itemCounts[$id] ?? 0,
            ];
        }

        $avgScore = $scoreAgg['_avg']['scorePercent'] ?? null;
        $closedPairs = [];
        foreach ($closedNcrs as $n) if ($n['closedAt']) $closedPairs[] = [$n['createdAt'], $n['closedAt']];
        $overduePairs = array_map(fn ($a) => [$a['dueDate'], $today], $overdueActions);
        $openTotal = 0;
        foreach ($openBySeverity as $r) $openTotal += $r['_count']['_all'];

        return [
            'from' => Accounting::isoInstant($start),
            'to' => Accounting::isoInstant($end),
            'audits' => [
                'planned' => $planned,
                'completed' => $completed,
                'overdue' => $overdueAudits,
                'cancelled' => $cancelled,
                'planAdherence' => self::rate($scheduledDone, $scheduled),
                'coverage' => self::rate(count($auditedOrders), $completedOrders),
                'auditedWorkOrders' => count($auditedOrders),
                'completedWorkOrders' => $completedOrders,
                'averageScore' => $avgScore !== null ? ReportWindow::num((float)$avgScore) : null,
                'passRate' => self::rate($outcomeCount('PASS'), $completed),
                'conditionalRate' => self::rate($outcomeCount('CONDITIONAL'), $completed),
                'failRate' => self::rate($outcomeCount('FAIL'), $completed),
                'criticalFailures' => $scoreAgg['_sum']['criticalFailures'] ?? 0,
            ],
            'ncr' => [
                'raised' => $raised,
                'raisedBySource' => self::obj(array_column(array_map(fn ($r) => [$r['source'], $r['_count']['_all']], $bySource), 1, 0)),
                'open' => $openTotal,
                'openBySeverity' => self::obj(array_column(array_map(fn ($r) => [$r['severity'], $r['_count']['_all']], $openBySeverity), 1, 0)),
                'overdue' => $overdueNcrs,
                'averageDaysToClose' => self::avgDays($closedPairs),
                'byRootCauseCategory' => self::obj(array_column(array_map(fn ($r) => [(string)$r['rootCauseCategory'], $r['_count']['_all']], $byCategory), 1, 0)),
            ],
            'capa' => [
                'open' => $openActions,
                'overdue' => count($overdueActions),
                'completedOnTimeRate' => self::rate($onTime, count($completedActions)),
                'firstTimeEffectiveRate' => self::rate($verifiedFirstTime, $verified),
                'averageDaysOverdue' => self::avgDays($overduePairs),
            ],
            'byTechnician' => array_slice($techRows, 0, 20),
            'topFailingItems' => $top,
            'service' => [
                'completedVisits' => $visits,
                'complaints' => $complaints,
                'complaintsPer100Visits' => $visits ? ReportWindow::num(floor(($complaints / $visits) * 1000 + 0.5) / 10) : null,
                'retreatments' => $retreatments,
                'retreatmentRate' => self::rate($retreatments, $visits),
                'incidents' => $incidents,
                'incidentsByKind' => self::obj(array_column(array_map(fn ($r) => [$r['kind'], $r['_count']['_all']], $incidentsByKind), 1, 0)),
            ],
        ];
    }

    // ======================================================================
    // Routes
    // ======================================================================

    public static function register(Router $r): void
    {
        $uuid = 'opt|uuid';
        $reason = ['reason' => 'req|string|min:3|max:191'];

        // --- audits ---
        $r->get('/quality/audits', fn (Request $req) => self::listAudits($req), ['perm' => ['quality.audit'], 'query' => [
            'status' => 'opt|enum:QualityAuditStatus', 'kind' => 'opt|enum:QualityAuditKind', 'auditorId' => $uuid, 'auditeeId' => $uuid,
            'mine' => 'opt|in:true,false',
        ] + Page::RULES]);
        $r->get('/quality/audit-candidates', fn (Request $req) => self::candidates($req), ['perm' => ['quality.manageAudits'], 'query' => [
            'days' => 'opt|int|min:1|max:90', 'limit' => 'opt|int|min:1|max:50',
        ]]);
        $r->get('/quality/audits/:id', fn (Request $req) => self::findAudit($req->param('id')), ['perm' => ['quality.audit']]);
        $r->post('/quality/audits', fn (Request $req) => self::createAudit($req), ['perm' => ['quality.audit'], 'body' => [
            'kind' => 'req|enum:QualityAuditKind', 'templateId' => 'req|uuid', 'scheduledAt' => 'req|date',
            'workOrderId' => $uuid, 'siteId' => $uuid, 'branchId' => $uuid, 'auditeeId' => $uuid, 'auditorId' => $uuid,
        ]]);
        $r->post('/quality/audits/:id/start', fn (Request $req) => self::startAudit($req), ['perm' => ['quality.audit']]);
        $r->post('/quality/audits/:id/submit', fn (Request $req) => self::submitAudit($req), ['perm' => ['quality.audit'], 'body' => [
            'answers' => ['req|arr|max:200', 'of' => [
                'itemId' => 'req|uuid', 'result' => 'req|enum:ChecklistResult', 'note' => 'opt|string|max:5000',
                'photoUrls' => ['opt|arr|max:10', 'of' => 'string'], 'raiseNcr' => 'opt|bool',
            ]],
            'summary' => 'opt|string|max:10000', 'customerRating' => 'opt|int|min:1|max:5', 'photoUrls' => ['opt|arr|max:20', 'of' => 'string'],
        ]]);
        $r->post('/quality/audits/:id/cancel', fn (Request $req) => self::cancelAudit($req), ['perm' => ['quality.manageAudits'], 'body' => $reason]);

        // --- non-conformances ---
        $r->get('/quality/non-conformances', fn (Request $req) => self::listNcrs($req), ['perm' => ['quality.raiseNcr'], 'query' => [
            'status' => 'opt|enum:NonConformanceStatus', 'source' => 'opt|enum:NonConformanceSource', 'severity' => 'opt|enum:SeverityLevel',
            'ownerId' => $uuid, 'siteId' => $uuid, 'overdue' => 'opt|in:true,false', 'open' => 'opt|in:true,false',
        ] + Page::RULES]);
        $r->get('/quality/non-conformances/:id', fn (Request $req) => self::findNcr($req->param('id')), ['perm' => ['quality.ownActions']]);
        $r->post('/quality/non-conformances', fn (Request $req) => self::createNcr($req), ['perm' => ['quality.raiseNcr'], 'body' => [
            'source' => 'req|enum:NonConformanceSource', 'title' => 'req|string|min:3|max:191', 'description' => 'req|string|min:5|max:10000',
            'severity' => 'opt|enum:SeverityLevel', 'siteId' => $uuid, 'workOrderId' => $uuid, 'complaintId' => $uuid, 'incidentId' => $uuid,
            'ownerId' => $uuid, 'dueDate' => 'opt|date',
        ]]);
        $r->patch('/quality/non-conformances/:id', fn (Request $req) => self::updateNcr($req), ['perm' => ['quality.ownActions'], 'body' => [
            'ownerId' => $uuid, 'dueDate' => 'opt|date', 'severity' => 'opt|enum:SeverityLevel', 'rootCause' => 'opt|string|max:10000',
            'rootCauseCategory' => 'opt|enum:RootCauseCategory',
        ]]);
        $r->post('/quality/non-conformances/:id/actions', fn (Request $req) => self::addAction($req), ['perm' => ['quality.ownActions'], 'body' => [
            'kind' => 'req|enum:CorrectiveActionKind', 'description' => 'req|string|min:5|max:10000', 'ownerId' => 'req|uuid',
            'dueDate' => 'req|date', 'retreatmentVisitId' => $uuid,
        ]]);
        $r->post('/quality/non-conformances/:id/close', fn (Request $req) => self::closeNcr($req), ['perm' => ['quality.manageNcr'], 'body' => [
            'closureNote' => 'req|string|min:5|max:10000',
        ]]);
        $r->post('/quality/non-conformances/:id/cancel', fn (Request $req) => self::cancelNcr($req), ['perm' => ['quality.manageNcr'], 'body' => $reason]);

        // --- corrective actions ---
        $r->get('/quality/actions', fn (Request $req) => self::listActions($req), ['perm' => ['quality.ownActions'], 'query' => [
            'status' => 'opt|enum:CorrectiveActionStatus', 'mine' => 'opt|in:true,false', 'overdue' => 'opt|in:true,false', 'open' => 'opt|in:true,false',
        ] + Page::RULES]);
        $r->patch('/quality/actions/:id', fn (Request $req) => self::updateAction($req), ['perm' => ['quality.manageNcr'], 'body' => [
            'ownerId' => $uuid, 'dueDate' => 'opt|date', 'description' => 'opt|string|min:5|max:10000',
        ]]);
        $r->post('/quality/actions/:id/start', fn (Request $req) => self::startAction($req), ['perm' => ['quality.ownActions']]);
        $r->post('/quality/actions/:id/complete', fn (Request $req) => self::completeAction($req), ['perm' => ['quality.ownActions'], 'body' => [
            'completionNote' => 'req|string|min:5|max:10000', 'evidenceUrls' => ['opt|arr|max:10', 'of' => 'string'],
        ]]);
        $r->post('/quality/actions/:id/verify', fn (Request $req) => self::verifyAction($req), ['perm' => ['quality.manageNcr'], 'body' => [
            'accepted' => 'req|bool', 'note' => 'req|string|min:3|max:10000',
        ]]);
        $r->post('/quality/actions/:id/cancel', fn (Request $req) => self::cancelAction($req), ['perm' => ['quality.manageNcr'], 'body' => $reason]);

        // --- KPIs ---
        $r->get('/quality/kpis', fn (Request $req) => self::kpis($req), ['perm' => ['quality.kpis'], 'query' => [
            'from' => 'opt|date', 'to' => 'opt|date', 'branchId' => $uuid,
        ]]);
    }
}
