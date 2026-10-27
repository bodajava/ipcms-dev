<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\Http\HttpException;
use Ipcms\Orm\Orm;
use Ipcms\Orm\PrismaError;
use Ipcms\Support\Accounting;
use Ipcms\Support\ChartOfAccounts;
use Ipcms\Support\Clock;
use Ipcms\Support\Dec;

/**
 * The general ledger (finance/ledger.service.ts). Every document that moves
 * money posts a balanced journal entry through post(), inside the caller's
 * transaction ($tx). Entries are immutable; a mistake is undone with reverse().
 *
 * Posting lines are arrays:
 *   ['accountId'|'systemKey' => ..., 'debit'|'credit' => numeric, 'description', 'customerId',
 *    'supplierId', 'branchId', 'projectId']
 */
final class Ledger
{
    /** Where an approved expense of each category is charged by default (EXPENSE_CATEGORY_ACCOUNT). */
    public const EXPENSE_CATEGORY_ACCOUNT = [
        'FUEL' => 'EXPENSE_FUEL', 'VEHICLE_MAINTENANCE' => 'EXPENSE_VEHICLE', 'EQUIPMENT' => 'EXPENSE_EQUIPMENT',
        'MATERIALS_PURCHASE' => 'PURCHASES_MATERIALS', 'SALARIES' => 'EXPENSE_SALARIES', 'RENT' => 'EXPENSE_RENT',
        'UTILITIES' => 'EXPENSE_UTILITIES', 'LICENCES' => 'EXPENSE_LICENCES', 'MARKETING' => 'EXPENSE_MARKETING',
        'OTHER' => 'EXPENSE_OTHER',
    ];

    /** Control accounts a manual journal may not touch. */
    public const CONTROL_ACCOUNTS = ['AR', 'AP'];

    public function __construct(private readonly Orm $orm)
    {
    }

    /** Next number of a per-year document series (JV-2026-000001), taken inside the caller's transaction. */
    public function nextReference(Orm $tx, string $prefix, ?\DateTimeInterface $at = null): string
    {
        $year = \DateTimeImmutable::createFromInterface($at ?? Orm::now())->setTimezone(Clock::zone())->format('Y');
        $key = "$prefix-$year";
        try {
            $row = $tx->documentSequence->upsert([
                'where' => ['key' => $key],
                'create' => ['key' => $key, 'value' => 1],
                'update' => ['value' => ['increment' => 1]],
            ]);
        } catch (PrismaError $e) {
            if ($e->prismaCode !== 'P2002') throw $e;
            $row = $tx->documentSequence->update(['where' => ['key' => $key], 'data' => ['value' => ['increment' => 1]]]);
        }
        return $key . '-' . str_pad((string)$row['value'], 6, '0', STR_PAD_LEFT);
    }

    public function accountId(Orm $tx, string $systemKey): string
    {
        $find = fn () => $tx->ledgerAccount->findUnique(['where' => ['systemKey' => $systemKey], 'select' => ['id' => true]]);
        $account = $find();
        // The Node API created the default chart at boot; here the first posting that finds it
        // missing does (bin/cron.php does it too), so a freshly migrated database just works.
        if (!$account && ChartOfAccounts::ensure($tx) > 0) $account = $find();
        if (!$account) {
            throw HttpException::badRequest("The chart of accounts has no \"$systemKey\" account. Run php bin/cron.php to create the default chart.");
        }
        return $account['id'];
    }

    /** The treasury account (with its ledger account) a payment lands in; must be active. */
    public function treasuryLedger(Orm $tx, ?string $treasuryAccountId = null): array
    {
        $find = fn () => $treasuryAccountId
            ? $tx->treasuryAccount->findUnique(['where' => ['id' => $treasuryAccountId]])
            : $tx->treasuryAccount->findFirst(['where' => ['ledgerAccount' => ['systemKey' => 'CASH_DEFAULT']]]);
        $treasury = $find();
        if (!$treasury && !$treasuryAccountId) {
            ChartOfAccounts::ensure($tx);
            $treasury = $find();
        }
        if (!$treasury) throw HttpException::badRequest('Cash or bank account not found');
        if (!$treasury['isActive']) throw HttpException::badRequest("{$treasury['name']} is not active");
        return $treasury;
    }

    public function assertOpen(Orm $tx, \DateTimeInterface $date): void
    {
        $settings = $tx->companySettings->findUnique(['where' => ['id' => 'singleton'], 'select' => ['booksClosedThrough' => true]]);
        $closed = $settings['booksClosedThrough'] ?? null;
        if ($closed && $date->getTimestamp() <= $closed->getTimestamp()) {
            throw HttpException::badRequest('The books are closed through ' . Accounting::iso($closed) . '; post this on a later date');
        }
    }

    /**
     * Posts a balanced entry. Idempotent on (sourceType, sourceId).
     *
     * @param array{date:\DateTimeInterface|string,memo:string,sourceType:string,sourceId?:?string,postedById?:?string,lines:list<array<string,mixed>>} $input
     */
    public function post(Orm $tx, array $input): array
    {
        $date = Accounting::date($input['date']);
        $lines = [];
        foreach ($input['lines'] as $l) {
            $l['debit'] = Dec::round(Dec::norm($l['debit'] ?? 0));
            $l['credit'] = Dec::round(Dec::norm($l['credit'] ?? 0));
            // A zero tax line on a tax-free invoice is simply not written.
            if (!Dec::isZero($l['debit']) || !Dec::isZero($l['credit'])) $lines[] = $l;
        }
        if (count($lines) < 2) throw HttpException::badRequest('A journal entry needs at least two lines');
        foreach ($lines as $l) {
            if (Dec::lt($l['debit'], 0) || Dec::lt($l['credit'], 0)) throw HttpException::badRequest('Journal amounts cannot be negative');
            if (!Dec::isZero($l['debit']) && !Dec::isZero($l['credit'])) throw HttpException::badRequest('A journal line is either a debit or a credit, not both');
        }
        $debits = Dec::sum(array_column($lines, 'debit'));
        $credits = Dec::sum(array_column($lines, 'credit'));
        if (!Dec::eq($debits, $credits)) {
            throw HttpException::badRequest('The entry does not balance: debits ' . Dec::fixed($debits) . ', credits ' . Dec::fixed($credits));
        }

        $sourceId = $input['sourceId'] ?? null;
        if ($sourceId) {
            $existing = $tx->journalEntry->findUnique([
                'where' => ['sourceType_sourceId' => ['sourceType' => $input['sourceType'], 'sourceId' => $sourceId]],
                'include' => ['lines' => true],
            ]);
            if ($existing) return $existing;
        }

        $this->assertOpen($tx, $date);

        $keys = array_values(array_unique(array_filter(array_column($lines, 'systemKey') ?: [])));
        $ids = array_values(array_unique(array_filter(array_column($lines, 'accountId') ?: [])));
        $or = [];
        if ($ids) $or[] = ['id' => ['in' => $ids]];
        if ($keys) $or[] = ['systemKey' => ['in' => $keys]];
        $load = function () use ($tx, $or): array {
            $byId = [];
            $byKey = [];
            foreach ($tx->ledgerAccount->findMany(['where' => ['OR' => $or]]) as $a) {
                $byId[$a['id']] = $a;
                if ($a['systemKey'] !== null) $byKey[$a['systemKey']] = $a;
            }
            return [$byId, $byKey];
        };
        [$byId, $byKey] = $load();
        // A freshly migrated database has no chart yet: the first posting creates the default one.
        if (array_diff($keys, array_keys($byKey)) && ChartOfAccounts::ensure($tx) > 0) [$byId, $byKey] = $load();

        $data = [];
        foreach ($lines as $l) {
            $account = !empty($l['accountId']) ? ($byId[$l['accountId']] ?? null) : (!empty($l['systemKey']) ? ($byKey[$l['systemKey']] ?? null) : null);
            if (!$account) {
                throw HttpException::badRequest(!empty($l['systemKey']) ? "The chart of accounts has no \"{$l['systemKey']}\" account" : 'Ledger account not found');
            }
            if (!$account['isActive'] || !$account['isPostable']) {
                throw HttpException::badRequest("{$account['code']} {$account['nameEn']} does not accept postings");
            }
            $row = ['accountId' => $account['id'], 'debit' => $l['debit'], 'credit' => $l['credit']];
            foreach (['description', 'customerId', 'supplierId', 'branchId', 'projectId'] as $k) {
                if (isset($l[$k])) $row[$k] = $l[$k];
            }
            $data[] = $row;
        }

        $reference = $this->nextReference($tx, 'JV');
        return $tx->journalEntry->create([
            'data' => [
                'reference' => $reference,
                'date' => $date,
                'memo' => mb_substr($input['memo'], 0, 191),
                'sourceType' => $input['sourceType'],
                'sourceId' => $sourceId,
                'postedById' => $input['postedById'] ?? null,
                'lines' => ['create' => $data],
            ],
            'include' => ['lines' => true],
        ]);
    }

    /**
     * Undoes an entry with a mirror image dated `date` (today by default).
     *
     * @param array{reason:string,date?:\DateTimeInterface|string|null,postedById?:?string} $opts
     */
    public function reverse(Orm $tx, string $entryId, array $opts): array
    {
        $entry = $tx->journalEntry->findUnique(['where' => ['id' => $entryId], 'include' => ['lines' => true]]);
        if (!$entry) throw HttpException::badRequest('Journal entry not found');
        if ($entry['sourceType'] === 'REVERSAL') throw HttpException::badRequest('A reversal cannot itself be reversed');
        $n = $tx->journalEntry->updateMany(['where' => ['id' => $entryId, 'status' => 'POSTED'], 'data' => ['status' => 'REVERSED']]);
        if ($n['count'] === 0) throw HttpException::badRequest('This entry has already been reversed');
        $date = Accounting::date($opts['date'] ?? null);
        $this->assertOpen($tx, $date);
        $reference = $this->nextReference($tx, 'JV');
        return $tx->journalEntry->create([
            'data' => [
                'reference' => $reference,
                'date' => $date,
                'memo' => mb_substr("Reversal of {$entry['reference']}: {$opts['reason']}", 0, 191),
                'sourceType' => 'REVERSAL',
                'sourceId' => $entry['id'],
                'reversalOfId' => $entry['id'],
                'postedById' => $opts['postedById'] ?? null,
                'lines' => ['create' => array_map(fn ($l) => [
                    'accountId' => $l['accountId'], 'debit' => $l['credit'], 'credit' => $l['debit'], 'description' => $l['description'],
                    'customerId' => $l['customerId'], 'supplierId' => $l['supplierId'], 'branchId' => $l['branchId'], 'projectId' => $l['projectId'],
                ], $entry['lines'])],
            ],
            'include' => ['lines' => true],
        ]);
    }

    /** Reverses whatever entry a document posted; null when it posted none. */
    public function reverseSource(Orm $tx, string $sourceType, string $sourceId, array $opts): ?array
    {
        $entry = $tx->journalEntry->findUnique([
            'where' => ['sourceType_sourceId' => ['sourceType' => $sourceType, 'sourceId' => $sourceId]],
            'select' => ['id' => true, 'status' => true],
        ]);
        if (!$entry || $entry['status'] === 'REVERSED') return null;
        return $this->reverse($tx, $entry['id'], $opts);
    }
}
