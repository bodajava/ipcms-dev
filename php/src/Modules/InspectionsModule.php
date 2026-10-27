<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Services\Signatures;
use Ipcms\Support\Page;

final class InspectionsModule
{
    private const CREATE = [
        'customerId' => 'req|uuid', 'siteId' => 'req|uuid', 'scheduledAt' => 'req|date', 'inspectorId' => 'opt|uuid',
        'notes' => 'opt|string', 'durationMinutes' => 'opt|int|min:15|max:720',
    ];

    /** @return array<string,mixed> */
    private static function findOne(string $id): array
    {
        $storage = App::storage();
        $inspection = App::orm()->inspection->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'customer' => true, 'site' => ['include' => ['areas' => true]],
                'inspector' => ['select' => ['id' => true, 'fullName' => true]],
                'findings' => ['include' => ['pestType' => true, 'area' => true]], 'quotes' => true,
            ],
        ]);
        if (!$inspection) throw HttpException::notFound('Inspection not found');
        // photoUrls and each finding's photoUrl hold storage keys, resolved per response.
        $inspection['photoUrls'] = $storage->resolveUrls(is_array($inspection['photoUrls']) ? $inspection['photoUrls'] : []);
        foreach ($inspection['findings'] as $i => $f) {
            $inspection['findings'][$i]['photoUrl'] = $f['photoUrl'] ? $storage->resolveUrl($f['photoUrl']) : $f['photoUrl'];
        }
        return $inspection;
    }

    /** Once the customer has acknowledged the findings they are what was signed. */
    private static function assertNotSigned(string $id): void
    {
        if (App::signatures()->customerHasSigned($id)) {
            throw HttpException::conflict('The customer has signed this inspection; void the signature first');
        }
    }

    public static function register(Router $r): void
    {
        $r->get('/inspections', function (Request $req) {
            $p = Page::from($req->query);
            $where = !empty($req->query['status']) ? ['status' => $req->query['status']] : [];
            $orm = App::orm();
            $items = $orm->inspection->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['scheduledAt' => 'desc'],
                'include' => [
                    'customer' => ['select' => ['id' => true, 'name' => true]],
                    'site' => ['select' => ['id' => true, 'name' => true, 'city' => true]],
                    'inspector' => ['select' => ['id' => true, 'fullName' => true]],
                    '_count' => ['select' => ['findings' => true]],
                ],
            ]);
            return $p->envelope($items, $orm->inspection->count(['where' => $where]));
        }, ['perm' => ['inspections.read'], 'query' => Page::RULES + ['status' => 'opt|string']]);

        $r->get('/inspections/:id', function (Request $req) {
            $inspection = self::findOne($req->param('id'));
            return $inspection + ['signatures' => App::signatures()->forSubject('INSPECTION', $req->param('id'))];
        }, ['perm' => ['inspections.read']]);

        $r->post('/inspections', fn (Request $req) => App::reference()->withReference('inspection', fn (string $reference) => App::orm()->inspection->create([
            'data' => $req->body + ['reference' => $reference], 'include' => ['customer' => true, 'site' => true],
        ])), ['perm' => ['inspections.write'], 'body' => self::CREATE]);

        $r->patch('/inspections/:id', function (Request $req) {
            $id = $req->param('id');
            $current = self::findOne($id);
            self::assertNotSigned($id);
            $d = $req->body;
            // Only a booked inspection can be moved; a held one happened when it did.
            if (isset($d['scheduledAt']) && new \DateTimeImmutable($d['scheduledAt'], Orm::utc()) != $current['scheduledAt'] && $current['status'] !== 'SCHEDULED') {
                throw HttpException::badRequest('Only a scheduled inspection can be moved');
            }
            return App::orm()->inspection->update(['where' => ['id' => $id], 'data' => $d]);
        }, ['perm' => ['inspections.write'], 'body' => array_map(fn ($s) => str_replace('req|', 'opt|', $s), self::CREATE)]);

        // Technicians and supervisors carry out inspections in the field, so they can complete one; sales cannot.
        $r->post('/inspections/:id/complete', function (Request $req) {
            $id = $req->param('id');
            $dto = $req->body;
            self::findOne($id);
            self::assertNotSigned($id);
            $findings = $dto['findings'];
            $sig = $dto['customerSignature'] ?? null;
            $signerName = $dto['customerSignerName'] ?? null;
            $signerTitle = $dto['customerSignerTitle'] ?? null;
            $method = $dto['signatureMethod'] ?? null;
            // The signature fields are not Inspection columns.
            $rest = $dto;
            unset($rest['findings'], $rest['customerSignature'], $rest['customerSignerName'], $rest['customerSignerTitle'], $rest['signatureMethod']);

            if ($sig) {
                if (mb_strlen((string)$signerName) < 2 || mb_strlen((string)$signerName) > 120) {
                    throw HttpException::badRequest(['customerSignerName must be longer than or equal to 2 and shorter than or equal to 120 characters']);
                }
                if (!App::permissions()->has($req->user, 'signatures.signInspection')) throw HttpException::forbidden('Insufficient permission to capture a signature');
            }
            $signatures = App::signatures();
            $image = $sig ? $signatures->storeImage($sig) : null;
            try {
                return App::orm()->transaction(function (Orm $tx) use ($id, $findings, $rest, $req, $image, $signatures, $signerName, $signerTitle, $method) {
                    $tx->inspectionFinding->deleteMany(['where' => ['inspectionId' => $id]]);
                    if ($findings) $tx->inspectionFinding->createMany(['data' => array_map(fn ($f) => $f + ['inspectionId' => $id], $findings)]);
                    $updated = $tx->inspection->update([
                        'where' => ['id' => $id],
                        'data' => $rest + ['status' => 'COMPLETED', 'completedAt' => Orm::now(), 'inspectorId' => $req->user['sub']],
                        'include' => ['findings' => ['include' => ['pestType' => true]], 'customer' => true, 'site' => true],
                    ]);
                    if ($image) {
                        // Hashed after the findings are written, so the hash is of exactly what the customer acknowledged.
                        $signatures->recordInTx($tx, [
                            'subject' => 'INSPECTION', 'subjectId' => $id, 'party' => 'CUSTOMER', 'image' => $image,
                            'signerName' => (string)$signerName, 'signerTitle' => $signerTitle, 'method' => $method,
                            'contentHash' => Signatures::inspectionContentHash($updated),
                        ], $req->user, ['ip' => $req->ip, 'userAgent' => $req->userAgent()]);
                    }
                    return $updated;
                });
            } catch (\Throwable $e) {
                if ($image) App::storage()->remove($image['key']);
                throw $e;
            }
        }, ['perm' => ['inspections.complete'], 'body' => [
            'overallSeverity' => 'req|enum:SeverityLevel',
            'foodAndWaterSources' => 'opt|string', 'entryPoints' => 'opt|string', 'hygieneAndStorage' => 'opt|string', 'contributingFactors' => 'opt|string',
            'photoUrls' => ['opt|arr', 'of' => 'string'],
            'recommendations' => 'opt|string', 'previousTreatment' => 'opt|string', 'notes' => 'opt|string',
            'findings' => ['req|arr', 'of' => [
                'pestTypeId' => 'req|uuid', 'severity' => 'req|enum:SeverityLevel', 'areaId' => 'opt|uuid',
                'evidence' => 'opt|string', 'locationNote' => 'opt|string', 'photoUrl' => 'opt|string',
            ]],
            'customerSignature' => 'opt|string|max:' . Signatures::MAX_DATA_URL, 'customerSignerName' => 'opt|string',
            'customerSignerTitle' => 'opt|string|max:120', 'signatureMethod' => 'opt|enum:SignatureMethod',
        ]]);
    }
}
