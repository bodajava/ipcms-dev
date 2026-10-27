<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Orm\Orm;
use Ipcms\Orm\PrismaError;

/**
 * Human-readable document references (INS-2026-000123): a per-year row count,
 * with the unique `reference` column as the real guarantee and a retry on collision.
 */
final class Reference
{
    /** Prisma delegate name => prefix, exactly as the Node service. */
    private const PREFIX = [
        'inspection' => 'INS', 'quote' => 'QT', 'contract' => 'CTR', 'visit' => 'VST', 'workOrder' => 'WO',
        'complaint' => 'CMP', 'project' => 'PRJ', 'safetyIncident' => 'INC', 'treatmentPlan' => 'PLN',
        'purchaseOrder' => 'PO', 'purchaseReceipt' => 'GRN', 'purchaseRequisition' => 'PR', 'leaveRequest' => 'LV',
        'employeeProfile' => 'EMP', 'invoice' => 'INV', 'customer' => 'CUS', 'lead' => 'LD',
        'marketingCampaign' => 'MKT', 'qualityAudit' => 'QA', 'nonConformance' => 'NCR', 'correctiveAction' => 'CAPA',
    ];

    public function __construct(private readonly Orm $orm)
    {
    }

    public function next(string $kind): string
    {
        $year = (int)date('Y');
        $start = new \DateTimeImmutable("$year-01-01 00:00:00", Orm::utc());
        $count = $this->orm->$kind->count(['where' => ['createdAt' => ['gte' => $start]]]);
        return self::PREFIX[$kind] . '-' . $year . '-' . str_pad((string)($count + 1), 6, '0', STR_PAD_LEFT);
    }

    /**
     * @template T
     * @param callable(string):T $create
     * @return T
     */
    public function withReference(string $kind, callable $create): mixed
    {
        for ($attempt = 0; $attempt < 5; $attempt++) {
            $reference = $this->next($kind);
            try {
                return $create($reference);
            } catch (PrismaError $e) {
                if ($e->prismaCode !== 'P2002' || $attempt === 4) throw $e;
            }
        }
        throw new \RuntimeException('Could not allocate a unique reference');
    }
}
