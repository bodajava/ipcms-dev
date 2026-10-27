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
use Ipcms\Support\Dec;
use Ipcms\Support\PdfJson;
use Ipcms\Support\ReportWindow;

/** Operational reports (manual §17): consumption, histories, complaints, activity and stock position. */
final class ReportsModule
{
    private const DAY_MS = 86400000;

    /** reports.module.ts range(): an unparseable bound falls back to a 90-day window rather than all time. */
    private static function range(?string $from, ?string $to): array
    {
        $end = $to ? Accounting::parse($to) : Orm::now();
        $start = $from ? Accounting::parse($from) : ($end ?? Orm::now())->modify('-90 days');
        $safeEnd = $end ?? Orm::now();
        $safeStart = $start ?? $safeEnd->modify('-90 days');
        return [$safeStart, $safeEnd];
    }

    private static function ms(\DateTimeInterface $d): int
    {
        return (int)$d->format('U') * 1000 + (int)$d->format('v');
    }

    private static function strings(mixed $v): array
    {
        return is_array($v) ? array_values(array_filter($v, 'is_string')) : [];
    }

    private static function q(Request $req, string $k): ?string
    {
        $v = $req->query[$k] ?? null;
        return is_string($v) ? $v : null;
    }

    private static function materialConsumption(?string $from, ?string $to): array
    {
        [$start, $end] = self::range($from, $to);
        $materials = App::orm()->workOrderMaterial->findMany([
            'where' => ['workOrder' => ['completedAt' => ['gte' => $start, 'lte' => $end]]],
            'include' => ['batch' => ['include' => ['product' => true]], 'workOrder' => ['select' => ['id' => true, 'reference' => true]]],
        ]);
        $by = [];
        foreach ($materials as $m) {
            $p = $m['batch']['product'];
            $row = &$by['k:' . $p['id']];
            $row ??= ['productId' => $p['id'], 'code' => $p['code'], 'nameEn' => $p['nameEn'], 'nameAr' => $p['nameAr'], 'unit' => $p['unit'], 'quantity' => '0', 'wos' => []];
            $row['quantity'] = Dec::add($row['quantity'], $m['quantity']);
            $row['wos'][$m['workOrderId']] = true;
            unset($row);
        }
        $items = [];
        foreach ($by as $r) {
            $items[] = ['productId' => $r['productId'], 'code' => $r['code'], 'nameEn' => $r['nameEn'], 'nameAr' => $r['nameAr'], 'unit' => $r['unit'],
                'quantity' => $r['quantity'], 'workOrderCount' => count($r['wos'])];
        }
        usort($items, fn ($a, $b) => (float)$b['quantity'] <=> (float)$a['quantity']);
        return ['from' => Accounting::isoInstant($start), 'to' => Accounting::isoInstant($end), 'items' => $items];
    }

    private static function siteHistory(string $siteId): ?array
    {
        $site = App::orm()->site->findUnique([
            'where' => ['id' => $siteId],
            'include' => [
                'customer' => ['select' => ['id' => true, 'name' => true]],
                'inspections' => ['orderBy' => ['scheduledAt' => 'desc'], 'include' => ['findings' => ['include' => ['pestType' => true]]]],
                'visits' => [
                    'orderBy' => ['scheduledAt' => 'desc'],
                    'include' => [
                        'serviceType' => ['select' => ['nameEn' => true, 'nameAr' => true]],
                        'technician' => ['select' => ['fullName' => true]],
                        'workOrder' => ['include' => ['materials' => ['include' => ['batch' => ['include' => ['product' => true]]]]]],
                    ],
                ],
                'complaints' => ['orderBy' => ['createdAt' => 'desc']],
            ],
        ]);
        if (!$site) return null;
        return [
            'site' => ['id' => $site['id'], 'name' => $site['name'], 'city' => $site['city'], 'customer' => $site['customer']],
            'inspections' => array_map(fn ($i) => [
                'id' => $i['id'], 'reference' => $i['reference'], 'status' => $i['status'], 'scheduledAt' => $i['scheduledAt'], 'overallSeverity' => $i['overallSeverity'],
                'pests' => array_map(fn ($f) => ['nameEn' => $f['pestType']['nameEn'], 'nameAr' => $f['pestType']['nameAr']], $i['findings']),
            ], $site['inspections']),
            'visits' => array_map(fn ($v) => [
                'id' => $v['id'], 'reference' => $v['reference'], 'status' => $v['status'], 'scheduledAt' => $v['scheduledAt'],
                'service' => $v['serviceType'], 'technician' => $v['technician']['fullName'] ?? null,
                'materials' => array_map(fn ($m) => [
                    'productEn' => $m['batch']['product']['nameEn'], 'productAr' => $m['batch']['product']['nameAr'],
                    'quantity' => Dec::norm($m['quantity']), 'unit' => $m['batch']['product']['unit'],
                ], $v['workOrder']['materials'] ?? []),
            ], $site['visits']),
            'complaints' => array_map(fn ($c) => [
                'id' => $c['id'], 'reference' => $c['reference'], 'status' => $c['status'], 'severity' => $c['severity'],
                'subject' => $c['subject'], 'rootCause' => $c['rootCause'], 'createdAt' => $c['createdAt'],
            ], $site['complaints']),
        ];
    }

    private static function complaints(?string $from, ?string $to): array
    {
        [$start, $end] = self::range($from, $to);
        $rows = App::orm()->complaint->findMany([
            'where' => ['createdAt' => ['gte' => $start, 'lte' => $end]],
            'include' => ['customer' => ['select' => ['name' => true]], 'site' => ['select' => ['name' => true]]],
            'orderBy' => ['createdAt' => 'desc'],
        ]);
        $resolved = array_values(array_filter($rows, fn ($c) => $c['resolvedAt'] !== null));
        $measurable = array_values(array_filter($resolved, fn ($c) => self::ms($c['resolvedAt']) >= self::ms($c['createdAt'])));
        $totalDays = 0.0;
        foreach ($measurable as $c) $totalDays += (self::ms($c['resolvedAt']) - self::ms($c['createdAt'])) / self::DAY_MS;

        $causes = [];
        $sev = [];
        foreach ($rows as $c) {
            $s = &$sev[$c['severity']];
            $s = ($s ?? 0) + 1;
            unset($s);
            if (!$c['rootCause']) continue;
            $key = mb_strtolower(trim($c['rootCause']));
            $causes['k:' . $key] = ['cause' => $key, 'count' => ($causes['k:' . $key]['count'] ?? 0) + 1];
        }
        $causes = array_values($causes);
        usort($causes, fn ($a, $b) => $b['count'] <=> $a['count']);

        $avg = null;
        if ($measurable) {
            $avg = ReportWindow::num((float)number_format($totalDays / count($measurable), 1, '.', ''));
        }
        return [
            'from' => Accounting::isoInstant($start), 'to' => Accounting::isoInstant($end),
            'total' => count($rows),
            'open' => count(array_filter($rows, fn ($c) => $c['status'] === 'OPEN')),
            'resolvedCount' => count($resolved),
            'averageDaysToResolve' => $avg,
            'inconsistentDates' => count($resolved) - count($measurable),
            'bySeverity' => $sev ?: new \stdClass(),
            'topRootCauses' => array_slice($causes, 0, 5),
            'items' => array_map(fn ($c) => [
                'id' => $c['id'], 'reference' => $c['reference'], 'status' => $c['status'], 'severity' => $c['severity'], 'subject' => $c['subject'],
                'customer' => $c['customer']['name'], 'site' => $c['site']['name'] ?? null, 'rootCause' => $c['rootCause'],
                'correctiveAction' => $c['correctiveAction'], 'createdAt' => $c['createdAt'], 'resolvedAt' => $c['resolvedAt'],
            ], $rows),
        ];
    }

    private static function inspectionReport(string $id): ?array
    {
        $i = App::orm()->inspection->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'customer' => ['select' => ['id' => true, 'name' => true, 'code' => true]],
                'site' => ['select' => ['id' => true, 'name' => true, 'city' => true, 'address' => true]],
                'inspector' => ['select' => ['id' => true, 'fullName' => true]],
                'findings' => ['include' => ['pestType' => true, 'area' => ['select' => ['name' => true]]]],
            ],
        ]);
        if (!$i) return null;
        return [
            'id' => $i['id'], 'reference' => $i['reference'], 'status' => $i['status'], 'scheduledAt' => $i['scheduledAt'], 'completedAt' => $i['completedAt'],
            'customer' => $i['customer'], 'site' => $i['site'], 'inspector' => $i['inspector'], 'overallSeverity' => $i['overallSeverity'],
            'foodAndWaterSources' => $i['foodAndWaterSources'], 'entryPoints' => $i['entryPoints'],
            'hygieneAndStorage' => $i['hygieneAndStorage'], 'contributingFactors' => $i['contributingFactors'],
            'photoUrls' => App::storage()->resolveUrls(self::strings($i['photoUrls'])),
            'recommendations' => $i['recommendations'], 'previousTreatment' => $i['previousTreatment'], 'notes' => $i['notes'],
            'findings' => array_map(fn ($f) => [
                'pestEn' => $f['pestType']['nameEn'], 'pestAr' => $f['pestType']['nameAr'], 'severity' => $f['severity'],
                'area' => $f['area']['name'] ?? null, 'locationNote' => $f['locationNote'], 'evidence' => $f['evidence'],
            ], $i['findings']),
            'signatures' => App::signatures()->forSubject('INSPECTION', $i['id']),
        ];
    }

    private static function serviceReport(string $id): ?array
    {
        $orm = App::orm();
        $wo = $orm->workOrder->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'visit' => ['include' => [
                    'site' => ['select' => ['id' => true, 'name' => true, 'city' => true, 'customer' => ['select' => ['id' => true, 'name' => true]]]],
                    'serviceType' => ['select' => ['nameEn' => true, 'nameAr' => true]],
                    'technician' => ['select' => ['id' => true, 'fullName' => true]],
                ]],
                'materials' => ['include' => ['batch' => ['include' => ['product' => true]]]],
                'observations' => ['include' => ['pestType' => true]],
                'reviewedBy' => ['select' => ['id' => true, 'fullName' => true]],
                'checklistAnswers' => ['include' => ['item' => true, 'template' => true], 'orderBy' => ['item' => ['order' => 'asc']]],
                'deviceReadings' => [
                    'include' => [
                        'device' => ['select' => ['code' => true, 'type' => true, 'area' => ['select' => ['name' => true]]]],
                        'pestType' => ['select' => ['nameEn' => true, 'nameAr' => true]],
                    ],
                    'orderBy' => ['device' => ['code' => 'asc']],
                ],
            ],
        ]);
        if (!$wo) return null;
        $site = $wo['visit']['site'];
        $activeAtSite = $orm->monitoringDevice->count(['where' => ['siteId' => $site['id'], 'isActive' => true]]);
        $readings = $wo['deviceReadings'];
        $signatures = App::signatures()->forSubject('WORK_ORDER', $wo['id']);
        $cond = fn (string $c) => count(array_filter($readings, fn ($r) => $r['condition'] === $c));
        $signed = false;
        foreach ($signatures as $s) if (($s['party'] ?? null) === 'CUSTOMER') $signed = true;
        if (!$signed) $signed = !empty($wo['customerSignature']);

        return [
            'id' => $wo['id'], 'reference' => $wo['reference'], 'status' => $wo['status'], 'startedAt' => $wo['startedAt'], 'completedAt' => $wo['completedAt'],
            'customer' => $site['customer'],
            'site' => ['id' => $site['id'], 'name' => $site['name'], 'city' => $site['city']],
            'service' => $wo['visit']['serviceType'], 'technician' => $wo['visit']['technician'],
            'treatmentNotes' => $wo['treatmentNotes'], 'postServiceAdvice' => $wo['postServiceAdvice'],
            'photoCount' => count(self::strings($wo['photoUrls'])),
            'signed' => $signed,
            'signatures' => $signatures,
            'observations' => array_map(fn ($o) => [
                'pestEn' => $o['pestType']['nameEn'], 'pestAr' => $o['pestType']['nameAr'], 'severity' => $o['severity'],
                'locationNote' => $o['locationNote'], 'notes' => $o['notes'],
            ], $wo['observations']),
            'materials' => array_map(fn ($m) => [
                'product' => $m['batch']['product']['nameEn'], 'productAr' => $m['batch']['product']['nameAr'], 'batchNo' => $m['batch']['batchNo'],
                'quantity' => Dec::norm($m['quantity']), 'unit' => $m['batch']['product']['unit'], 'dosageNote' => $m['dosageNote'],
            ], $wo['materials']),
            'review' => ['reviewedBy' => $wo['reviewedBy'], 'reviewedAt' => $wo['reviewedAt'], 'notes' => $wo['reviewNotes']],
            'devices' => [
                'activeAtSite' => $activeAtSite,
                'checked' => count($readings),
                'withActivity' => count(array_filter($readings, fn ($r) => !empty($r['activity']))),
                'missing' => $cond('MISSING'), 'damaged' => $cond('DAMAGED'), 'inaccessible' => $cond('INACCESSIBLE'),
                'baitReplaced' => count(array_filter($readings, fn ($r) => !empty($r['baitReplaced']))),
                'exceptions' => array_values(array_map(fn ($r) => [
                    'code' => $r['device']['code'], 'type' => $r['device']['type'], 'area' => $r['device']['area']['name'] ?? null,
                    'condition' => $r['condition'], 'activity' => $r['activity'],
                    'pestEn' => $r['pestType']['nameEn'] ?? null, 'pestAr' => $r['pestType']['nameAr'] ?? null,
                    'catchCount' => $r['catchCount'], 'baitConsumedPct' => $r['baitConsumedPct'], 'notes' => $r['notes'],
                ], array_filter($readings, fn ($r) => !empty($r['activity']) || $r['condition'] !== 'OK'))),
            ],
            'checklist' => array_map(fn ($a) => [
                'prompt' => $a['item']['promptEn'], 'promptAr' => $a['item']['promptAr'], 'isCritical' => $a['item']['isCritical'],
                'result' => $a['result'], 'note' => $a['note'],
            ], $wo['checklistAnswers']),
        ];
    }

    private static function customerHistory(string $id): ?array
    {
        $c = App::orm()->customer->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'sites' => ['include' => ['_count' => ['select' => ['visits' => true, 'inspections' => true]]]],
                'contracts' => ['orderBy' => ['startDate' => 'desc'], 'include' => ['_count' => ['select' => ['visits' => true]]]],
                'complaints' => ['orderBy' => ['createdAt' => 'desc']],
                'invoices' => ['orderBy' => ['dueDate' => 'desc']],
            ],
        ]);
        if (!$c) return null;
        $invoiced = Dec::sum(array_column($c['invoices'], 'total'));
        $paid = Dec::sum(array_column($c['invoices'], 'amountPaid'));
        return [
            'customer' => ['id' => $c['id'], 'code' => $c['code'], 'name' => $c['name'], 'type' => $c['type']],
            'totals' => [
                'sites' => count($c['sites']), 'contracts' => count($c['contracts']), 'complaints' => count($c['complaints']),
                'invoiced' => $invoiced, 'paid' => $paid, 'outstanding' => Dec::sub($invoiced, $paid),
            ],
            'sites' => array_map(fn ($s) => ['id' => $s['id'], 'name' => $s['name'], 'city' => $s['city'], 'visits' => $s['_count']['visits'], 'inspections' => $s['_count']['inspections']], $c['sites']),
            'contracts' => array_map(fn ($k) => [
                'id' => $k['id'], 'reference' => $k['reference'], 'status' => $k['status'], 'startDate' => $k['startDate'], 'endDate' => $k['endDate'], 'visits' => $k['_count']['visits'],
            ], $c['contracts']),
            'complaints' => array_map(fn ($x) => ['reference' => $x['reference'], 'status' => $x['status'], 'subject' => $x['subject'], 'createdAt' => $x['createdAt']], $c['complaints']),
        ];
    }

    private static function contractDocument(string $id): ?array
    {
        $c = App::orm()->contract->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'customer' => ['select' => [
                    'id' => true, 'code' => true, 'name' => true, 'taxNumber' => true,
                    'contacts' => ['select' => ['name' => true, 'role' => true, 'isPrimary' => true], 'orderBy' => ['isPrimary' => 'desc'], 'take' => 1],
                ]],
                'site' => ['select' => ['id' => true, 'name' => true, 'city' => true, 'address' => true]],
                'services' => ['include' => ['serviceType' => ['select' => ['code' => true, 'nameEn' => true, 'nameAr' => true]]]],
                'quote' => ['select' => ['id' => true, 'reference' => true]],
            ],
        ]);
        if (!$c) return null;
        $contact = $c['customer']['contacts'][0] ?? null;
        return [
            'id' => $c['id'], 'reference' => $c['reference'], 'status' => $c['status'], 'frequency' => $c['frequency'],
            'startDate' => $c['startDate'], 'endDate' => $c['endDate'], 'visitsPerPeriod' => $c['visitsPerPeriod'],
            'value' => Dec::norm($c['value']), 'scope' => $c['scope'], 'terms' => $c['terms'],
            'customer' => ['id' => $c['customer']['id'], 'code' => $c['customer']['code'], 'name' => $c['customer']['name'], 'taxNumber' => $c['customer']['taxNumber']],
            'defaultSigner' => $contact ? ['name' => $contact['name'], 'title' => $contact['role']] : null,
            'site' => $c['site'],
            'services' => array_map(fn ($s) => $s['serviceType'], $c['services']),
            'quote' => $c['quote'],
            'signatures' => App::signatures()->forSubject('CONTRACT', $c['id']),
        ];
    }

    private static function contractVisits(string $id): ?array
    {
        $c = App::orm()->contract->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'customer' => ['select' => ['id' => true, 'name' => true]],
                'site' => ['select' => ['id' => true, 'name' => true]],
                'visits' => ['orderBy' => ['scheduledAt' => 'asc'], 'include' => [
                    'technician' => ['select' => ['fullName' => true]],
                    'serviceType' => ['select' => ['nameEn' => true]],
                    'workOrder' => ['select' => ['completedAt' => true, 'reviewedAt' => true]],
                ]],
            ],
        ]);
        if (!$c) return null;
        $n = count($c['visits']);
        $completed = count(array_filter($c['visits'], fn ($v) => $v['status'] === 'COMPLETED'));
        $missed = count(array_filter($c['visits'], fn ($v) => $v['status'] === 'MISSED'));
        return [
            'contract' => [
                'id' => $c['id'], 'reference' => $c['reference'], 'status' => $c['status'], 'startDate' => $c['startDate'], 'endDate' => $c['endDate'],
                'customer' => $c['customer'], 'site' => $c['site'],
            ],
            'totals' => [
                'scheduled' => $n, 'completed' => $completed, 'missed' => $missed,
                'completionRate' => $n > 0 ? ReportWindow::num(ReportWindow::round($completed / $n * 100)) : null,
            ],
            'visits' => array_map(fn ($v) => [
                'reference' => $v['reference'], 'status' => $v['status'], 'kind' => $v['kind'], 'scheduledAt' => $v['scheduledAt'],
                'completedAt' => $v['workOrder']['completedAt'] ?? null, 'reviewedAt' => $v['workOrder']['reviewedAt'] ?? null,
                'technician' => $v['technician']['fullName'] ?? null, 'service' => $v['serviceType']['nameEn'] ?? null,
            ], $c['visits']),
        ];
    }

    private static function activity(?string $from, ?string $to): array
    {
        [$start, $end] = self::range($from, $to);
        $w = ['gte' => $start, 'lte' => $end];
        $orm = App::orm();
        $payments = $orm->payment->findMany(['where' => ['createdAt' => $w], 'select' => ['amount' => true]]);
        return [
            'from' => Accounting::isoInstant($start), 'to' => Accounting::isoInstant($end),
            'visitsCompleted' => $orm->visit->count(['where' => ['status' => 'COMPLETED', 'workOrder' => ['completedAt' => $w]]]),
            'visitsMissed' => $orm->visit->count(['where' => ['status' => 'MISSED', 'scheduledAt' => $w]]),
            'inspectionsCompleted' => $orm->inspection->count(['where' => ['status' => 'COMPLETED', 'completedAt' => $w]]),
            'workOrdersReviewed' => $orm->workOrder->count(['where' => ['reviewedAt' => $w]]),
            'complaintsRaised' => $orm->complaint->count(['where' => ['createdAt' => $w]]),
            'invoicesIssued' => $orm->invoice->count(['where' => ['issueDate' => $w]]),
            'paymentsRecorded' => count($payments),
            'collected' => Dec::sum(array_column($payments, 'amount')),
        ];
    }

    private static function stockPosition(): array
    {
        $products = App::orm()->product->findMany([
            'where' => ['isActive' => true], 'orderBy' => ['nameEn' => 'asc'],
            'include' => ['batches' => ['include' => ['warehouse' => ['select' => ['id' => true, 'name' => true]]]]],
        ]);
        $now = Orm::now();
        $soon = $now->modify('+60 days');
        return array_map(function ($p) use ($now, $soon) {
            $onHand = Dec::sum(array_column($p['batches'], 'quantity'));
            return [
                'id' => $p['id'], 'code' => $p['code'], 'nameEn' => $p['nameEn'], 'nameAr' => $p['nameAr'], 'kind' => $p['kind'], 'unit' => $p['unit'],
                'packSize' => $p['packSize'] === null ? null : Dec::norm($p['packSize']),
                'packDescription' => $p['packDescription'],
                'onHand' => $onHand, 'reorderLevel' => Dec::norm($p['reorderLevel']),
                'belowReorder' => Dec::lte($onHand, $p['reorderLevel']),
                'batches' => array_values(array_map(fn ($b) => [
                    'batchNo' => $b['batchNo'], 'quantity' => Dec::norm($b['quantity']), 'expiryDate' => $b['expiryDate'],
                    'expired' => $b['expiryDate'] ? $b['expiryDate'] < $now : false,
                    'expiringSoon' => $b['expiryDate'] ? ($b['expiryDate'] >= $now && $b['expiryDate'] <= $soon) : false,
                    'warehouse' => $b['warehouse']['name'],
                ], array_filter($p['batches'], fn ($b) => Dec::gt($b['quantity'], 0)))),
            ];
        }, $products);
    }

    /** What the audit log keeps of a PDF export: its shape, not its rows (reports.module.ts summarizePdfBody). */
    private static function summarizePdfBody(mixed $body): array
    {
        $b = is_array($body) ? $body : [];
        return [
            'title' => $b['title'] ?? null,
            'locale' => $b['locale'] ?? null,
            'columns' => is_array($b['columns'] ?? null) ? array_map(fn ($c) => is_array($c) ? ($c['key'] ?? null) : null, $b['columns']) : [],
            'rowCount' => is_array($b['rows'] ?? null) ? count($b['rows']) : 0,
            'signaturesOf' => $b['signaturesOf'] ?? null,
        ];
    }

    public static function register(Router $r): void
    {
        // No PDF engine on this host. The web app posts the same payload it would post to the Node API; with
        // ?format=json this answers with what the Node controller adds to it (the letterhead, who is printing and
        // the signatures captured on the record, read here after the permission check) and the browser draws the PDF.
        $r->post('/reports/pdf', function (Request $req) {
            $dto = Validator::validate($req->body, [
                'locale' => 'req|in:ar,en', 'title' => 'req|string|max:180',
                'signaturesOf' => ['opt|obj', 'fields' => [
                    'subject' => 'req|in:CONTRACT,INSPECTION,WORK_ORDER,QUOTE', 'subjectId' => 'req|uuid',
                ]],
            ]);
            if (!PdfJson::wants($req)) throw PdfJson::unavailable();
            $of = $dto['signaturesOf'] ?? null;
            return PdfJson::source('report', $dto['locale'], null, [
                'generatedBy' => PdfJson::generatedBy($req),
                'signatures' => $of ? PdfJson::signatures(App::signatures()->forPdf($of['subject'], $of['subjectId'], $req->user)) : [],
            ]);
        }, ['perm' => ['reports.pdf'], 'rate' => [30, 60], 'audit' => fn ($b) => self::summarizePdfBody($b)]);

        $window = ['from' => 'opt|any', 'to' => 'opt|any'];
        $r->get('/reports/material-consumption', fn (Request $req) => self::materialConsumption(self::q($req, 'from'), self::q($req, 'to')), ['perm' => ['reports.materialConsumption'], 'query' => $window]);
        $r->get('/reports/site-history/:siteId', fn (Request $req) => self::siteHistory($req->param('siteId')), ['perm' => ['reports.siteHistory']]);
        $r->get('/reports/complaints', fn (Request $req) => self::complaints(self::q($req, 'from'), self::q($req, 'to')), ['perm' => ['reports.complaints'], 'query' => $window]);
        $r->get('/reports/inspection/:id', fn (Request $req) => self::inspectionReport($req->param('id')), ['perm' => ['reports.inspection']]);
        $r->get('/reports/service/:workOrderId', fn (Request $req) => self::serviceReport($req->param('workOrderId')), ['perm' => ['reports.service']]);
        $r->get('/reports/customer-history/:customerId', fn (Request $req) => self::customerHistory($req->param('customerId')), ['perm' => ['reports.customerHistory']]);
        $r->get('/reports/contract/:contractId', fn (Request $req) => self::contractDocument($req->param('contractId')), ['perm' => ['contracts.read']]);
        $r->get('/reports/contract-visits/:contractId', fn (Request $req) => self::contractVisits($req->param('contractId')), ['perm' => ['reports.contractVisits']]);
        $r->get('/reports/activity', fn (Request $req) => self::activity(self::q($req, 'from'), self::q($req, 'to')), ['perm' => ['reports.activity'], 'query' => $window]);
        $r->get('/reports/stock-position', fn () => self::stockPosition(), ['perm' => ['reports.stockPosition']]);
    }
}
