<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Http\HttpException;
use Ipcms\Orm\Orm;
use Ipcms\Support\Stable;

/**
 * Signatures (manual §9) on contracts, quotes, inspection reports and visit
 * reports: a drawn image plus the evidence around it (who signed, in what
 * capacity, when, who held the device, from where, and a hash of what was
 * signed). A simple electronic signature, never edited: a wrong one is voided
 * with a reason and captured again.
 */
final class Signatures
{
    public const MAX_DATA_URL = 360_000;
    private const MAX_BYTES = 256 * 1024;

    /** Which parties may sign which document. */
    public const ALLOWED_PARTIES = [
        'CONTRACT' => ['CUSTOMER', 'COMPANY'],
        'INSPECTION' => ['CUSTOMER', 'INSPECTOR'],
        'WORK_ORDER' => ['CUSTOMER', 'TECHNICIAN'],
        'QUOTE' => ['CUSTOMER', 'COMPANY'],
    ];
    private const READ_KEY = ['CONTRACT' => 'contracts.read', 'INSPECTION' => 'inspections.read', 'WORK_ORDER' => 'workOrders.view', 'QUOTE' => 'quotes.read'];
    private const SIGN_KEY = ['CONTRACT' => 'signatures.signContract', 'INSPECTION' => 'signatures.signInspection', 'WORK_ORDER' => 'signatures.signWorkOrder', 'QUOTE' => 'signatures.signQuote'];
    private const STAFF_PARTIES = ['COMPANY', 'INSPECTOR', 'TECHNICIAN'];
    private const FK = ['CONTRACT' => 'contractId', 'INSPECTION' => 'inspectionId', 'WORK_ORDER' => 'workOrderId', 'QUOTE' => 'quoteId'];
    private const INCLUDE = [
        'signerUser' => ['select' => ['id' => true, 'fullName' => true]],
        'capturedBy' => ['select' => ['id' => true, 'fullName' => true]],
    ];

    public function __construct(private readonly Orm $orm, private readonly Permissions $permissions, private readonly Storage $storage)
    {
    }

    // --- content hashes (byte-identical to the Node implementation) --------

    public static function contractContentHash(array $c): string
    {
        $services = array_map(fn ($s) => $s['serviceTypeId'], $c['services']);
        sort($services, SORT_STRING);
        return hash('sha256', Stable::stringify([
            'reference' => $c['reference'], 'customerId' => $c['customerId'], 'siteId' => $c['siteId'], 'frequency' => $c['frequency'],
            'startDate' => $c['startDate'], 'endDate' => $c['endDate'], 'visitsPerPeriod' => $c['visitsPerPeriod'],
            'value' => (string)$c['value'], 'scope' => $c['scope'] ?? null, 'terms' => $c['terms'] ?? null, 'services' => $services,
        ]));
    }

    public static function inspectionContentHash(array $i): string
    {
        $findings = array_map(fn ($f) => Stable::stringify([
            'pestTypeId' => $f['pestTypeId'], 'areaId' => $f['areaId'], 'severity' => $f['severity'],
            'evidence' => $f['evidence'], 'locationNote' => $f['locationNote'],
        ]), $i['findings']);
        sort($findings, SORT_STRING);
        return hash('sha256', Stable::stringify([
            'overallSeverity' => $i['overallSeverity'], 'foodAndWaterSources' => $i['foodAndWaterSources'], 'entryPoints' => $i['entryPoints'],
            'hygieneAndStorage' => $i['hygieneAndStorage'], 'contributingFactors' => $i['contributingFactors'],
            'recommendations' => $i['recommendations'], 'findings' => $findings,
        ]));
    }

    public static function quoteContentHash(array $q): string
    {
        $lines = array_map(fn ($l) => Stable::stringify([
            'serviceTypeId' => $l['serviceTypeId'], 'description' => $l['description'] ?? null, 'areaSqm' => isset($l['areaSqm']) ? (string)$l['areaSqm'] : null,
            'quantity' => (string)$l['quantity'], 'unitPrice' => (string)$l['unitPrice'], 'discountRate' => (string)$l['discountRate'], 'lineTotal' => (string)$l['lineTotal'],
        ]), $q['lines']);
        sort($lines, SORT_STRING);
        return hash('sha256', Stable::stringify([
            'reference' => $q['reference'], 'customerId' => $q['customerId'], 'siteId' => $q['siteId'], 'title' => $q['title'], 'validUntil' => $q['validUntil'],
            'terms' => $q['terms'] ?? null, 'notes' => $q['notes'] ?? null, 'discountAmount' => (string)$q['discountAmount'], 'taxRate' => (string)$q['taxRate'],
            'subtotal' => (string)$q['subtotal'], 'total' => (string)$q['total'], 'lines' => $lines,
        ]));
    }

    // --- capture ----------------------------------------------------------

    private static function ref(string $subject, string $id): array
    {
        return [self::FK[$subject] => $id];
    }

    private function assertMay(array $user, string $key): void
    {
        if (!$this->permissions->has($user, $key)) throw HttpException::forbidden('Insufficient permission for this action');
    }

    private function assertParty(string $subject, string $party): void
    {
        if (!in_array($party, self::ALLOWED_PARTIES[$subject], true)) {
            throw HttpException::badRequest('A ' . strtolower($subject) . ' is not signed by ' . strtolower($party));
        }
    }

    /** @param array<string,mixed> $dto */
    public function create(array $dto, array $user, array $evidence): array
    {
        $this->assertParty($dto['subject'], $dto['party']);
        $this->assertMay($user, self::READ_KEY[$dto['subject']]);
        $this->assertMay($user, self::SIGN_KEY[$dto['subject']]);
        $state = $this->subjectState($this->orm, $dto['subject'], $dto['subjectId']);
        if ($state['closedReason']) throw HttpException::badRequest($state['closedReason']);
        $this->assertSignerRole($dto['subject'], $dto['party'], $state, $user);
        $signer = $this->resolveSigner($dto['party'], $dto['signerName'] ?? null, $user);

        $image = $this->storeImage($dto['imageDataUrl']);
        try {
            $row = $this->orm->transaction(fn (Orm $tx) => $this->recordInTx($tx, [
                'subject' => $dto['subject'], 'subjectId' => $dto['subjectId'], 'party' => $dto['party'], 'image' => $image,
                'signerName' => $signer['name'], 'signerUserId' => $signer['userId'],
                'signerTitle' => isset($dto['signerTitle']) && trim($dto['signerTitle']) !== '' ? trim($dto['signerTitle']) : null,
                'method' => $dto['method'] ?? null, 'contentHash' => $state['contentHash'],
            ], $user, $evidence));
            return $this->present([$row], $state['contentHash'])[0];
        } catch (\Throwable $e) {
            // Storage is not in the transaction; do not leave an orphaned image.
            $this->storage->remove($image['key']);
            throw $e;
        }
    }

    /** Validates and stores the PNG. Call before the transaction. */
    public function storeImage(string $dataUrl): array
    {
        if (!preg_match('#^data:image/png;base64,[A-Za-z0-9+/=]+$#', $dataUrl) || strlen($dataUrl) > self::MAX_DATA_URL) {
            throw HttpException::badRequest('Signature must be a PNG image');
        }
        return $this->storage->saveDataUrl($dataUrl, 'signatures', ['maxBytes' => self::MAX_BYTES, 'minSize' => [50, 20], 'maxSize' => [2000, 1000]]);
    }

    /**
     * Writes the row inside the caller's transaction, enforcing one active
     * signature per party. Also used when a work order or inspection completes,
     * where the signature is part of the same write.
     *
     * @param array<string,mixed> $in
     */
    public function recordInTx(Orm $tx, array $in, array $user, array $evidence): array
    {
        $this->assertParty($in['subject'], $in['party']);
        $active = $tx->signature->findFirst(['where' => self::ref($in['subject'], $in['subjectId']) + ['party' => $in['party'], 'voidedAt' => null]]);
        if ($active) {
            if (empty($in['replace'])) throw HttpException::conflict('This party has already signed. Void that signature first.');
            $tx->signature->update(['where' => ['id' => $active['id']], 'data' => ['voidedAt' => Orm::now(), 'voidedById' => $user['sub'], 'voidReason' => 'Re-completed']]);
        }
        return $tx->signature->create([
            'data' => [
                'subject' => $in['subject'], 'party' => $in['party'],
            ] + self::ref($in['subject'], $in['subjectId']) + [
                'imageKey' => $in['image']['key'], 'imageSha256' => $in['image']['sha256'],
                'contentHash' => $in['contentHash'] ?? null, 'method' => $in['method'] ?? null,
                'signerName' => mb_substr(trim($in['signerName']), 0, 120),
                'signerTitle' => isset($in['signerTitle']) && trim((string)$in['signerTitle']) !== '' ? mb_substr(trim($in['signerTitle']), 0, 120) : null,
                'signerUserId' => $in['signerUserId'] ?? null, 'capturedById' => $user['sub'],
                'ip' => isset($evidence['ip']) ? substr((string)$evidence['ip'], 0, 191) : null,
                'userAgent' => isset($evidence['userAgent']) ? substr((string)$evidence['userAgent'], 0, 512) : null,
            ],
            'include' => self::INCLUDE,
        ]);
    }

    // --- reading ----------------------------------------------------------

    /** @param array{subject:string,subjectId:string,includeVoided?:bool} $q */
    public function list(array $q, array $user): array
    {
        $this->assertMay($user, self::READ_KEY[$q['subject']]);
        return $this->forSubject($q['subject'], $q['subjectId'], !empty($q['includeVoided']));
    }

    /** The signatures on one record, images inline. For callers that already checked the reader may see it. */
    public function forSubject(string $subject, string $subjectId, bool $includeVoided = false): array
    {
        $rows = $this->orm->signature->findMany([
            'where' => self::ref($subject, $subjectId) + ($includeVoided ? [] : ['voidedAt' => null]),
            'include' => self::INCLUDE, 'orderBy' => ['signedAt' => 'asc'],
        ]);
        if (!$rows) return [];
        try {
            $hash = $this->subjectState($this->orm, $subject, $subjectId)['contentHash'];
        } catch (\Throwable) {
            $hash = null;
        }
        return $this->present($rows, $hash);
    }

    /**
     * Signatures ready to draw into a PDF, after the reader's permission check.
     *
     * @return list<array{party:string,signerName:string,signerTitle:?string,signedAt:\DateTimeInterface,method:?string,image:?string}>
     */
    public function forPdf(string $subject, string $subjectId, array $user): array
    {
        $this->assertMay($user, self::READ_KEY[$subject]);
        $rows = $this->orm->signature->findMany(['where' => self::ref($subject, $subjectId) + ['voidedAt' => null], 'orderBy' => ['signedAt' => 'asc']]);
        return array_map(function ($r) {
            try {
                $image = $this->storage->read($r['imageKey']);
            } catch (\Throwable) {
                $image = null;
            }
            return ['party' => $r['party'], 'signerName' => $r['signerName'], 'signerTitle' => $r['signerTitle'], 'signedAt' => $r['signedAt'], 'method' => $r['method'], 'image' => $image];
        }, $rows);
    }

    /** Whether the customer has signed this inspection (it is then locked). */
    public function customerHasSigned(string $inspectionId): bool
    {
        return $this->orm->signature->count(['where' => ['inspectionId' => $inspectionId, 'party' => 'CUSTOMER', 'voidedAt' => null]]) > 0;
    }

    /** @param list<array<string,mixed>> $rows */
    public function present(array $rows, ?string $currentHash): array
    {
        return array_map(function ($r) use ($currentHash) {
            try {
                $bytes = $this->storage->read($r['imageKey']);
            } catch (\Throwable) {
                $bytes = null;
            }
            return [
                'id' => $r['id'], 'subject' => $r['subject'], 'party' => $r['party'], 'signerName' => $r['signerName'], 'signerTitle' => $r['signerTitle'],
                'signerUser' => $r['signerUser'], 'capturedBy' => $r['capturedBy'], 'signedAt' => $r['signedAt'], 'method' => $r['method'],
                'imageDataUrl' => $bytes !== null ? 'data:image/png;base64,' . base64_encode($bytes) : null,
                'imageSha256' => $r['imageSha256'],
                'contentChanged' => ($r['contentHash'] && $currentHash) ? $r['contentHash'] !== $currentHash : null,
                'voidedAt' => $r['voidedAt'], 'voidReason' => $r['voidReason'],
            ];
        }, $rows);
    }

    // --- voiding ----------------------------------------------------------

    public function void(string $id, string $reason, array $user): array
    {
        $row = $this->orm->signature->findUnique(['where' => ['id' => $id]]);
        if (!$row) throw HttpException::notFound('Signature not found');
        $this->assertMay($user, self::READ_KEY[$row['subject']]);
        $this->assertMay($user, 'signatures.void');
        if ($row['voidedAt']) throw HttpException::badRequest('This signature is already void');
        // The storage object is kept: a voided signature is still evidence.
        $updated = $this->orm->signature->update([
            'where' => ['id' => $id], 'data' => ['voidedAt' => Orm::now(), 'voidedById' => $user['sub'], 'voidReason' => trim($reason)], 'include' => self::INCLUDE,
        ]);
        return $this->present([$updated], null)[0];
    }

    // --- rules ------------------------------------------------------------

    /** The inspector signs their own inspection, the technician their own visit, unless the caller may act for others. */
    private function assertSignerRole(string $subject, string $party, array $state, array $user): void
    {
        if ($subject === 'INSPECTION' && $party === 'INSPECTOR') {
            if (($state['inspectorId'] ?? null) !== $user['sub'] && !$this->permissions->has($user, 'inspections.write')) {
                throw HttpException::forbidden('Only the inspector can sign as inspector');
            }
        }
        if ($subject === 'WORK_ORDER') {
            if (!empty($state['technicianId']) && $state['technicianId'] !== $user['sub'] && !$this->permissions->has($user, 'workOrders.actForOthers')) {
                throw HttpException::forbidden('This work order belongs to another technician');
            }
        }
    }

    /** A staff signer is named from their account, never from the request. */
    private function resolveSigner(string $party, ?string $signerName, array $user): array
    {
        if (in_array($party, self::STAFF_PARTIES, true)) {
            $me = $this->orm->user->findUnique(['where' => ['id' => $user['sub']], 'select' => ['fullName' => true]]);
            if (!$me) throw HttpException::forbidden('Unknown signer');
            return ['name' => $me['fullName'], 'userId' => $user['sub']];
        }
        $name = trim((string)$signerName);
        if (mb_strlen($name) < 2) throw HttpException::badRequest('The customer signer’s name is required');
        return ['name' => $name, 'userId' => null];
    }

    /** Loads the parent, its signing window and the hash of its content. */
    public function subjectState(Orm $db, string $subject, string $id): array
    {
        if ($subject === 'CONTRACT') {
            $c = $db->contract->findUnique(['where' => ['id' => $id], 'include' => ['services' => ['select' => ['serviceTypeId' => true]]]]);
            if (!$c) throw HttpException::notFound('Contract not found');
            return [
                'closedReason' => in_array($c['status'], ['DRAFT', 'ACTIVE', 'SUSPENDED'], true) ? null : 'A ' . strtolower($c['status']) . ' contract cannot be signed',
                'contentHash' => self::contractContentHash($c),
            ];
        }
        if ($subject === 'INSPECTION') {
            $i = $db->inspection->findUnique(['where' => ['id' => $id], 'include' => ['findings' => true]]);
            if (!$i) throw HttpException::notFound('Inspection not found');
            return [
                'closedReason' => $i['status'] === 'COMPLETED' ? null : 'Only a completed inspection can be signed',
                'inspectorId' => $i['inspectorId'], 'contentHash' => self::inspectionContentHash($i),
            ];
        }
        if ($subject === 'QUOTE') {
            $q = $db->quote->findUnique(['where' => ['id' => $id], 'include' => ['lines' => true]]);
            if (!$q) throw HttpException::notFound('Quote not found');
            // A quote is signed to issue it, to accept it, and once accepted; a rejected or expired one is history.
            return [
                'closedReason' => in_array($q['status'], ['DRAFT', 'SENT', 'ACCEPTED'], true) ? null : 'A ' . strtolower($q['status']) . ' quote cannot be signed',
                'contentHash' => self::quoteContentHash($q),
            ];
        }
        $wo = $db->workOrder->findUnique(['where' => ['id' => $id], 'include' => ['visit' => ['select' => ['technicianId' => true]]]]);
        if (!$wo) throw HttpException::notFound('Work order not found');
        return [
            'closedReason' => in_array($wo['status'], ['APPROVED', 'CLOSED'], true) ? 'An approved or closed work order cannot be signed' : null,
            'technicianId' => $wo['visit']['technicianId'], 'contentHash' => null,
        ];
    }
}
