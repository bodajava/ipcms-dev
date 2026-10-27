<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Services\Ledger;
use Ipcms\Support\Accounting;
use Ipcms\Support\Dec;
use Ipcms\Support\Page;

/**
 * Finance (§16, §17): chart of accounts, treasury, journals, receivables,
 * payables and the financial statements. The ledger itself is Services\Ledger.
 */
final class FinanceModule
{
    private const BILLED = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE'];
    private const OPEN_BILLS = ['POSTED', 'PARTIALLY_PAID'];
    private const BUCKETS = ['notDue', 'd1_30', 'd31_60', 'd61_90', 'd90plus'];
    private const DIRECTLY_REVERSIBLE = ['MANUAL', 'OPENING_BALANCE', 'TREASURY_TRANSFER'];

    private static function ledger(): Ledger
    {
        return App::service(Ledger::class);
    }

    /** class-validator's @Matches failure, which the shared Validator has no rule for. */
    private static function matches(array $dto, string $field, string $regex): void
    {
        if (isset($dto[$field]) && !preg_match($regex, (string)$dto[$field])) {
            throw HttpException::badRequest(["$field must match $regex regular expression"]);
        }
    }

    /** Compares like String.localeCompare for the codes used here (case-insensitive first). */
    private static function codeCmp(string $a, string $b): int
    {
        return strcmp(strtolower($a), strtolower($b)) ?: strcmp($b, $a);
    }

    // ======================================================================
    // Accounts
    // ======================================================================

    private static function isDebitNormal(string $type): bool
    {
        return $type === 'ASSET' || $type === 'EXPENSE';
    }

    private static function signed(string $type, string $debit, string $credit): string
    {
        return self::isDebitNormal($type) ? Dec::sub($debit, $credit) : Dec::sub($credit, $debit);
    }

    /** @return array<string,array{debit:string,credit:string}> Σdebit and Σcredit per account for lines matching $where */
    private static function sumsByAccount(array $where): array
    {
        $rows = App::orm()->journalLine->groupBy(['by' => ['accountId'], 'where' => $where, '_sum' => ['debit' => true, 'credit' => true]]);
        $out = [];
        foreach ($rows as $r) $out[$r['accountId']] = ['debit' => $r['_sum']['debit'] ?? '0', 'credit' => $r['_sum']['credit'] ?? '0'];
        return $out;
    }

    private static function accountsTree(?string $asOf): array
    {
        $orm = App::orm();
        $end = $asOf ? Accounting::date($asOf) : null;
        $accounts = $orm->ledgerAccount->findMany([
            'orderBy' => ['code' => 'asc'],
            'include' => ['treasury' => ['select' => ['id' => true, 'code' => true]], '_count' => ['select' => ['lines' => true]]],
        ]);
        $sums = self::sumsByAccount($end ? ['entry' => ['date' => ['lte' => $end]]] : []);
        $children = [];
        foreach ($accounts as $a) $children[$a['parentId'] ?? ''][] = $a;
        $out = [];
        $walk = function (string $parentId, int $depth) use (&$walk, &$out, $children, $sums): string {
            $total = '0';
            foreach ($children[$parentId] ?? [] as $a) {
                $index = count($out);
                $out[] = $a + ['depth' => $depth, 'balance' => '0'];
                $own = $sums[$a['id']] ?? null;
                $mine = $own ? self::signed($a['type'], $own['debit'], $own['credit']) : '0';
                $balance = Dec::add($mine, $walk($a['id'], $depth + 1));
                $out[$index]['balance'] = $balance;
                $total = Dec::add($total, $balance);
            }
            return $total;
        };
        $walk('', 0);
        return $out;
    }

    private static function assertParent(string $parentId, string $type, ?string $selfId = null): void
    {
        $orm = App::orm();
        $parent = $orm->ledgerAccount->findUnique(['where' => ['id' => $parentId]]);
        if (!$parent) throw HttpException::badRequest('Parent account not found');
        if ($parent['type'] !== $type) throw HttpException::badRequest('A sub-account must be the same type as its parent');
        if ($parent['isPostable']) throw HttpException::badRequest('The parent must be a header account, which takes no postings');
        $cursor = $parent['parentId'];
        while ($selfId && $cursor) {
            if ($cursor === $selfId) throw HttpException::badRequest('That would make a loop in the chart');
            $next = $orm->ledgerAccount->findUnique(['where' => ['id' => $cursor], 'select' => ['parentId' => true]]);
            $cursor = $next['parentId'] ?? null;
        }
    }

    private static function createAccount(array $dto): array
    {
        self::matches($dto, 'code', '/^[0-9A-Za-z.-]{1,20}$/');
        $orm = App::orm();
        $code = trim($dto['code']);
        if ($orm->ledgerAccount->findUnique(['where' => ['code' => $code]])) throw HttpException::badRequest("Account code $code is already used");
        if (!empty($dto['parentId'])) self::assertParent($dto['parentId'], $dto['type']);
        return $orm->ledgerAccount->create(['data' => [
            'code' => $code, 'nameAr' => $dto['nameAr'], 'nameEn' => $dto['nameEn'], 'type' => $dto['type'],
            'parentId' => $dto['parentId'] ?? null, 'isPostable' => $dto['isPostable'] ?? true,
        ]]);
    }

    private static function updateAccount(string $id, array $dto): array
    {
        self::matches($dto, 'code', '/^[0-9A-Za-z.-]{1,20}$/');
        $orm = App::orm();
        $account = $orm->ledgerAccount->findUnique(['where' => ['id' => $id], 'include' => ['_count' => ['select' => ['lines' => true, 'children' => true]]]]);
        if (!$account) throw HttpException::notFound('Account not found');
        $hasLines = $account['_count']['lines'] > 0;
        if (!empty($dto['type']) && $dto['type'] !== $account['type']) {
            if ($account['systemKey'] || $hasLines || $account['_count']['children']) {
                throw HttpException::badRequest('Only an unused, non-system account can change type');
            }
        }
        if (($dto['isActive'] ?? null) === false && $account['systemKey']) {
            throw HttpException::badRequest('A system account is used by the posting rules and stays active');
        }
        if (($dto['isPostable'] ?? null) === false && $hasLines) throw HttpException::badRequest('This account already has postings; it cannot become a header');
        if (($dto['isPostable'] ?? null) === true && $account['_count']['children']) throw HttpException::badRequest('An account with sub-accounts is a header');
        if (!empty($dto['code']) && trim($dto['code']) !== $account['code']) {
            if ($orm->ledgerAccount->findUnique(['where' => ['code' => trim($dto['code'])]])) throw HttpException::badRequest('Account code already used');
        }
        if (!empty($dto['parentId'])) {
            if ($dto['parentId'] === $id) throw HttpException::badRequest('An account cannot be its own parent');
            self::assertParent($dto['parentId'], $dto['type'] ?? $account['type'], $id);
        }
        if (isset($dto['code'])) $dto['code'] = trim($dto['code']);
        return $orm->ledgerAccount->update(['where' => ['id' => $id], 'data' => $dto]);
    }

    private static function accountLedger(string $id, ?string $from, ?string $to): array
    {
        $orm = App::orm();
        $account = $orm->ledgerAccount->findUnique(['where' => ['id' => $id]]);
        if (!$account) throw HttpException::notFound('Account not found');
        ['start' => $start, 'end' => $end] = Accounting::dayWindow($from, $to, 90);
        $before = $orm->journalLine->aggregate(['where' => ['accountId' => $id, 'entry' => ['date' => ['lt' => $start]]], '_sum' => ['debit' => true, 'credit' => true]]);
        $lines = $orm->journalLine->findMany([
            'where' => ['accountId' => $id, 'entry' => ['date' => ['gte' => $start, 'lte' => $end]]],
            'orderBy' => [['entry' => ['date' => 'asc']], ['entry' => ['createdAt' => 'asc']]],
            'take' => 2000,
            'include' => [
                'entry' => ['select' => ['id' => true, 'reference' => true, 'date' => true, 'memo' => true, 'sourceType' => true]],
                'customer' => ['select' => ['id' => true, 'name' => true]],
                'supplier' => ['select' => ['id' => true, 'name' => true]],
            ],
        ]);
        $opening = self::signed($account['type'], $before['_sum']['debit'] ?? '0', $before['_sum']['credit'] ?? '0');
        $running = $opening;
        $rows = [];
        foreach ($lines as $l) {
            $running = Dec::add($running, self::signed($account['type'], $l['debit'], $l['credit']));
            $rows[] = $l + ['balance' => $running];
        }
        return [
            'account' => $account, 'from' => Accounting::iso($start), 'to' => Accounting::iso($end),
            'opening' => $opening, 'closing' => $running, 'lines' => $rows,
        ];
    }

    // ======================================================================
    // Treasury
    // ======================================================================

    private static function treasuryList(): array
    {
        $orm = App::orm();
        $accounts = $orm->treasuryAccount->findMany([
            'orderBy' => [['isActive' => 'desc'], ['kind' => 'asc'], ['code' => 'asc']],
            'include' => [
                'branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                'ledgerAccount' => ['select' => ['id' => true, 'code' => true]],
            ],
        ]);
        $sums = self::sumsByAccount(['accountId' => ['in' => array_column($accounts, 'ledgerAccountId')]]);
        return array_map(function ($a) use ($sums) {
            $s = $sums[$a['ledgerAccountId']] ?? null;
            return $a + ['balance' => $s ? Dec::sub($s['debit'], $s['credit']) : '0'];
        }, $accounts);
    }

    private static function treasuryOptions(): array
    {
        return App::orm()->treasuryAccount->findMany([
            'where' => ['isActive' => true], 'orderBy' => [['kind' => 'asc'], ['code' => 'asc']],
            'select' => ['id' => true, 'code' => true, 'name' => true, 'kind' => true],
        ]);
    }

    /** Cash boxes go 1110, 1111...; banks 1151, 1152... under their header. */
    private static function nextChildCode(Orm $tx, string $parentCode, array $siblings): string
    {
        $used = [];
        foreach ($tx->ledgerAccount->findMany(['select' => ['code' => true]]) as $a) $used[$a['code']] = true;
        $numeric = array_values(array_filter(array_map(fn ($c) => $c === '' ? 0 : (is_numeric($c) ? (float)$c : null), $siblings), fn ($n) => $n !== null));
        $next = is_numeric($parentCode) ? (int)max((float)$parentCode, ...($numeric ?: [(float)$parentCode])) + 1 : ((int)(microtime(true) * 1000)) % 100000;
        while (isset($used[(string)$next])) $next++;
        return (string)$next;
    }

    private static function createTreasury(array $dto, array $user): array
    {
        self::matches($dto, 'code', '/^[0-9A-Za-z_-]{2,20}$/');
        $orm = App::orm();
        $code = strtoupper(trim($dto['code']));
        if ($orm->treasuryAccount->findUnique(['where' => ['code' => $code]])) throw HttpException::badRequest("Code $code is already used");
        return $orm->transaction(function (Orm $tx) use ($dto, $user, $code) {
            $parent = $tx->ledgerAccount->findUnique([
                'where' => ['systemKey' => $dto['kind'] === 'BANK' ? 'BANK_HEADER' : 'CASH_HEADER'],
                'include' => ['children' => ['select' => ['code' => true]]],
            ]);
            if (!$parent) throw HttpException::badRequest('The chart has no cash or bank header');
            $ledgerCode = self::nextChildCode($tx, $parent['code'], array_column($parent['children'], 'code'));
            $ledgerAccount = $tx->ledgerAccount->create(['data' => [
                'code' => $ledgerCode, 'nameAr' => $dto['name'], 'nameEn' => $dto['name'], 'type' => 'ASSET', 'parentId' => $parent['id'],
            ]]);
            $data = ['code' => $code, 'name' => $dto['name'], 'kind' => $dto['kind'], 'ledgerAccountId' => $ledgerAccount['id']];
            foreach (['bankName', 'accountNumber', 'iban', 'branchId'] as $k) if (isset($dto[$k])) $data[$k] = $dto[$k];
            $account = $tx->treasuryAccount->create(['data' => $data]);
            if (!empty($dto['openingBalance']) && Dec::gt($dto['openingBalance'], 0)) {
                self::ledger()->post($tx, [
                    'date' => $dto['openingDate'] ?? Orm::now(), 'memo' => "Opening balance of {$account['name']}", 'sourceType' => 'OPENING_BALANCE',
                    'sourceId' => $account['id'], 'postedById' => $user['sub'],
                    'lines' => [
                        ['accountId' => $ledgerAccount['id'], 'debit' => $dto['openingBalance']],
                        ['systemKey' => 'OPENING_BALANCE', 'credit' => $dto['openingBalance']],
                    ],
                ]);
            }
            return $account;
        });
    }

    private static function updateTreasury(string $id, array $dto): array
    {
        self::matches($dto, 'code', '/^[0-9A-Za-z_-]{2,20}$/');
        $orm = App::orm();
        $account = $orm->treasuryAccount->findUnique(['where' => ['id' => $id]]);
        if (!$account) throw HttpException::notFound('Account not found');
        if (($dto['isActive'] ?? null) === false) {
            $s = $orm->journalLine->aggregate(['where' => ['accountId' => $account['ledgerAccountId']], '_sum' => ['debit' => true, 'credit' => true]]);
            if (!Dec::isZero(Dec::sub($s['_sum']['debit'] ?? '0', $s['_sum']['credit'] ?? '0'))) {
                throw HttpException::badRequest('Transfer the balance out before closing this account');
            }
        }
        return $orm->transaction(function (Orm $tx) use ($id, $dto, $account) {
            if (!empty($dto['name'])) {
                $tx->ledgerAccount->update(['where' => ['id' => $account['ledgerAccountId']], 'data' => ['nameAr' => $dto['name'], 'nameEn' => $dto['name']]]);
            }
            return $tx->treasuryAccount->update(['where' => ['id' => $id], 'data' => array_intersect_key($dto, array_flip(['name', 'bankName', 'accountNumber', 'iban', 'branchId', 'isActive']))]);
        });
    }

    private static function treasuryStatement(string $id, ?string $from, ?string $to): array
    {
        $orm = App::orm();
        $account = $orm->treasuryAccount->findUnique(['where' => ['id' => $id]]);
        if (!$account) throw HttpException::notFound('Account not found');
        ['start' => $start, 'end' => $end] = Accounting::dayWindow($from, $to, 30);
        $before = $orm->journalLine->aggregate(['where' => ['accountId' => $account['ledgerAccountId'], 'entry' => ['date' => ['lt' => $start]]], '_sum' => ['debit' => true, 'credit' => true]]);
        $lines = $orm->journalLine->findMany([
            'where' => ['accountId' => $account['ledgerAccountId'], 'entry' => ['date' => ['gte' => $start, 'lte' => $end]]],
            'orderBy' => [['entry' => ['date' => 'asc']], ['entry' => ['createdAt' => 'asc']]],
            'take' => 2000,
            'include' => ['entry' => ['select' => ['id' => true, 'reference' => true, 'date' => true, 'memo' => true, 'sourceType' => true]]],
        ]);
        $opening = Dec::sub($before['_sum']['debit'] ?? '0', $before['_sum']['credit'] ?? '0');
        $running = $opening;
        $inflow = '0';
        $outflow = '0';
        $rows = [];
        foreach ($lines as $l) {
            $running = Dec::sub(Dec::add($running, $l['debit']), $l['credit']);
            $inflow = Dec::add($inflow, $l['debit']);
            $outflow = Dec::add($outflow, $l['credit']);
            $rows[] = [
                'id' => $l['id'], 'date' => $l['entry']['date'], 'reference' => $l['entry']['reference'], 'memo' => $l['entry']['memo'],
                'sourceType' => $l['entry']['sourceType'], 'debit' => $l['debit'], 'credit' => $l['credit'], 'balance' => $running,
            ];
        }
        return [
            'account' => $account, 'from' => Accounting::iso($start), 'to' => Accounting::iso($end), 'opening' => $opening,
            'inflow' => $inflow, 'outflow' => $outflow, 'closing' => $running, 'lines' => $rows,
        ];
    }

    private static function transfer(array $dto, array $user): array
    {
        if ($dto['fromId'] === $dto['toId']) throw HttpException::badRequest('Choose two different accounts');
        return App::orm()->transaction(function (Orm $tx) use ($dto, $user) {
            $from = self::ledger()->treasuryLedger($tx, $dto['fromId']);
            $to = self::ledger()->treasuryLedger($tx, $dto['toId']);
            $amount = Dec::norm($dto['amount']);
            return self::ledger()->post($tx, [
                'date' => $dto['date'], 'memo' => !empty($dto['memo']) ? $dto['memo'] : "Transfer {$from['name']} → {$to['name']}",
                'sourceType' => 'TREASURY_TRANSFER', 'postedById' => $user['sub'],
                'lines' => [['accountId' => $to['ledgerAccountId'], 'debit' => $amount], ['accountId' => $from['ledgerAccountId'], 'credit' => $amount]],
            ]);
        });
    }

    // ======================================================================
    // Journals and settings
    // ======================================================================

    private static function journalsList(array $q): array
    {
        $p = Page::from($q);
        $window = (!empty($q['from']) || !empty($q['to'])) ? Accounting::dayWindow($q['from'] ?? null, $q['to'] ?? null, 36500) : null;
        $enums = (require dirname(__DIR__) . '/Generated/schema.php')['enums'];
        $where = [];
        if (!empty($q['sourceType']) && in_array($q['sourceType'], $enums['JournalSource'], true)) $where['sourceType'] = $q['sourceType'];
        if ($window) $where['date'] = ['gte' => $window['start'], 'lte' => $window['end']];
        if ($p->q !== null) $where['OR'] = [['reference' => ['contains' => $p->q]], ['memo' => ['contains' => $p->q]]];
        $orm = App::orm();
        $items = $orm->journalEntry->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => [['date' => 'desc'], ['createdAt' => 'desc']],
            'include' => ['postedBy' => ['select' => ['id' => true, 'fullName' => true]], 'lines' => ['select' => ['debit' => true]]],
        ]);
        $items = array_map(function ($e) {
            $total = Dec::sum(array_column($e['lines'], 'debit'));
            unset($e['lines']);
            return $e + ['total' => $total];
        }, $items);
        return $p->envelope($items, $orm->journalEntry->count(['where' => $where]));
    }

    private static function journalOne(string $id): array
    {
        $entry = App::orm()->journalEntry->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'postedBy' => ['select' => ['id' => true, 'fullName' => true]],
                'reversalOf' => ['select' => ['id' => true, 'reference' => true]],
                'reversedBy' => ['select' => ['id' => true, 'reference' => true]],
                'lines' => ['include' => [
                    'account' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                    'customer' => ['select' => ['id' => true, 'name' => true]],
                    'supplier' => ['select' => ['id' => true, 'name' => true]],
                    'branch' => ['select' => ['id' => true, 'code' => true]],
                    'project' => ['select' => ['id' => true, 'reference' => true]],
                ]],
            ],
        ]);
        return $entry ?? throw HttpException::notFound('Journal entry not found');
    }

    private static function createManual(array $dto, array $user): array
    {
        $accounts = App::orm()->ledgerAccount->findMany(['where' => ['id' => ['in' => array_column($dto['lines'], 'accountId')]], 'select' => ['id' => true, 'systemKey' => true, 'code' => true]]);
        foreach ($accounts as $a) {
            if ($a['systemKey'] && in_array($a['systemKey'], Ledger::CONTROL_ACCOUNTS, true)) {
                throw HttpException::badRequest("Account {$a['code']} is a control account; post to it through invoices or supplier bills");
            }
        }
        return App::orm()->transaction(fn (Orm $tx) => self::ledger()->post($tx, [
            'date' => $dto['date'], 'memo' => $dto['memo'], 'sourceType' => 'MANUAL', 'postedById' => $user['sub'], 'lines' => $dto['lines'],
        ]));
    }

    private static function reverseJournal(string $id, array $dto, array $user): array
    {
        $entry = self::journalOne($id);
        if (!in_array($entry['sourceType'], self::DIRECTLY_REVERSIBLE, true)) {
            throw HttpException::badRequest('This entry came from a document; cancel or void that document instead');
        }
        return App::orm()->transaction(fn (Orm $tx) => self::ledger()->reverse($tx, $id, [
            'reason' => $dto['reason'], 'date' => $dto['date'] ?? null, 'postedById' => $user['sub'],
        ]));
    }

    private static function settings(): array
    {
        $s = App::orm()->companySettings->findUnique(['where' => ['id' => 'singleton'], 'select' => ['currency' => true, 'booksClosedThrough' => true, 'expenseApprovalLimit' => true]]);
        return [
            'currency' => $s['currency'] ?? 'EGP',
            'booksClosedThrough' => $s['booksClosedThrough'] ?? null,
            'expenseApprovalLimit' => $s['expenseApprovalLimit'] ?? null,
        ];
    }

    private static function updateSettings(array $dto): array
    {
        $orm = App::orm();
        if (!$orm->companySettings->findUnique(['where' => ['id' => 'singleton']])) throw HttpException::badRequest('Finish the setup wizard first');
        $data = [];
        if (array_key_exists('booksClosedThrough', $dto)) $data['booksClosedThrough'] = $dto['booksClosedThrough'] ? Accounting::date($dto['booksClosedThrough']) : null;
        if (array_key_exists('expenseApprovalLimit', $dto)) $data['expenseApprovalLimit'] = $dto['expenseApprovalLimit'] === null ? null : Dec::norm($dto['expenseApprovalLimit']);
        $orm->companySettings->update(['where' => ['id' => 'singleton'], 'data' => $data]);
        return self::settings();
    }

    /** Journals the documents recorded before the ledger existed. Idempotent. */
    private static function backfill(array $user): array
    {
        $orm = App::orm();
        $ledger = self::ledger();
        $result = ['invoices' => 0, 'payments' => 0, 'expenses' => 0, 'skippedClosed' => 0];
        $posted = function (string $type) use ($orm): array {
            return array_fill_keys(array_filter(array_column($orm->journalEntry->findMany(['where' => ['sourceType' => $type], 'select' => ['sourceId' => true]]), 'sourceId')), true);
        };
        $closed = self::settings()['booksClosedThrough'];
        $isClosed = fn (\DateTimeInterface $d) => $closed && Accounting::date($d)->getTimestamp() <= $closed->getTimestamp();

        $done = $posted('INVOICE');
        $invoices = $orm->invoice->findMany(['where' => ['status' => ['notIn' => ['DRAFT', 'CANCELLED']]]]);
        foreach ($invoices as $inv) {
            if (isset($done[$inv['id']])) continue;
            if ($isClosed($inv['issueDate'])) {
                $result['skippedClosed']++;
                continue;
            }
            $orm->transaction(fn (Orm $tx) => InvoicesModule::postInvoice($tx, $inv, $user['sub']));
            $result['invoices']++;
        }

        $done = $posted('CUSTOMER_PAYMENT');
        $payments = $orm->payment->findMany(['where' => ['reversedAt' => null], 'include' => ['invoice' => true]]);
        foreach ($payments as $p) {
            if (isset($done[$p['id']])) continue;
            if ($isClosed($p['paidAt'])) {
                $result['skippedClosed']++;
                continue;
            }
            $orm->transaction(function (Orm $tx) use ($p, $user, $ledger) {
                $treasury = $ledger->treasuryLedger($tx, $p['treasuryAccountId']);
                $ledger->post($tx, [
                    'date' => $p['paidAt'], 'memo' => "Payment on {$p['invoice']['reference']}", 'sourceType' => 'CUSTOMER_PAYMENT',
                    'sourceId' => $p['id'], 'postedById' => $user['sub'],
                    'lines' => [
                        ['accountId' => $treasury['ledgerAccountId'], 'debit' => $p['amount']],
                        ['systemKey' => 'AR', 'credit' => $p['amount'], 'customerId' => $p['invoice']['customerId'], 'projectId' => $p['invoice']['projectId']],
                    ],
                ]);
                if (!$p['treasuryAccountId']) $tx->payment->update(['where' => ['id' => $p['id']], 'data' => ['treasuryAccountId' => $treasury['id']]]);
            });
            $result['payments']++;
        }

        $doneAccruals = $posted('EXPENSE');
        $donePayouts = $posted('EXPENSE_PAYMENT');
        $expenses = $orm->expense->findMany(['where' => ['status' => ['in' => ['APPROVED', 'PAID']]]]);
        foreach ($expenses as $e) {
            // A claim that went through approval accrues on approval; one recorded before the workflow was simply paid.
            $accrued = isset($doneAccruals[$e['id']]);
            $paid = isset($donePayouts[$e['id']]);
            $legacy = !$e['approvedAt'];
            if ($paid || ($accrued && $e['status'] === 'APPROVED')) continue;
            $date = ($e['status'] === 'PAID' && $legacy) ? $e['incurredOn'] : ($accrued ? ($e['paidAt'] ?? $e['incurredOn']) : $e['incurredOn']);
            if ($isClosed($date)) {
                $result['skippedClosed']++;
                continue;
            }
            $orm->transaction(function (Orm $tx) use ($e, $user, $ledger, $accrued, $legacy, $date) {
                $debit = ExpensesModule::debitFor($tx, $e) + ['debit' => $e['amount']];
                if ($e['status'] === 'PAID' && $legacy) {
                    $treasury = $ledger->treasuryLedger($tx, $e['paidFromId']);
                    $ledger->post($tx, [
                        'date' => $date, 'memo' => "Expense: {$e['description']}", 'sourceType' => 'EXPENSE_PAYMENT', 'sourceId' => $e['id'], 'postedById' => $user['sub'],
                        'lines' => [$debit, ['accountId' => $treasury['ledgerAccountId'], 'credit' => $e['amount']]],
                    ]);
                    if (!$e['paidFromId']) $tx->expense->update(['where' => ['id' => $e['id']], 'data' => ['paidFromId' => $treasury['id']]]);
                    return;
                }
                if (!$accrued) {
                    $ledger->post($tx, [
                        'date' => $e['incurredOn'], 'memo' => "Expense: {$e['description']}", 'sourceType' => 'EXPENSE', 'sourceId' => $e['id'], 'postedById' => $user['sub'],
                        'lines' => [$debit, ['systemKey' => 'EXPENSE_CLAIMS', 'credit' => $e['amount']]],
                    ]);
                }
                if ($e['status'] === 'PAID') {
                    $treasury = $ledger->treasuryLedger($tx, $e['paidFromId']);
                    $ledger->post($tx, [
                        'date' => $e['paidAt'] ?? $e['incurredOn'], 'memo' => "Expense paid: {$e['description']}", 'sourceType' => 'EXPENSE_PAYMENT',
                        'sourceId' => $e['id'], 'postedById' => $user['sub'],
                        'lines' => [['systemKey' => 'EXPENSE_CLAIMS', 'debit' => $e['amount']], ['accountId' => $treasury['ledgerAccountId'], 'credit' => $e['amount']]],
                    ]);
                }
            });
            $result['expenses']++;
        }
        return $result;
    }

    // ======================================================================
    // Receivables and payables aging
    // ======================================================================

    private static function bucket(int $daysOverdue): string
    {
        if ($daysOverdue <= 0) return 'notDue';
        if ($daysOverdue <= 30) return 'd1_30';
        if ($daysOverdue <= 60) return 'd31_60';
        if ($daysOverdue <= 90) return 'd61_90';
        return 'd90plus';
    }

    /**
     * Groups open amounts into per-party rows with a bucket per column, plus a totals row.
     *
     * @param list<array{partyId:string,dueDate:\DateTimeInterface,open:string}> $items
     * @param array<string,string> $names
     */
    private static function buildAging(array $items, array $names, \DateTimeImmutable $asOf): array
    {
        $blank = array_fill_keys([...self::BUCKETS, 'total'], '0');
        $rows = [];
        $totals = $blank;
        foreach ($items as $item) {
            if (Dec::lte($item['open'], 0)) continue;
            $bucket = self::bucket(Accounting::daysBetween(Accounting::date($item['dueDate']), $asOf));
            $row = $rows[$item['partyId']] ?? $blank;
            $row[$bucket] = Dec::add($row[$bucket], $item['open']);
            $row['total'] = Dec::add($row['total'], $item['open']);
            $totals[$bucket] = Dec::add($totals[$bucket], $item['open']);
            $totals['total'] = Dec::add($totals['total'], $item['open']);
            $rows[$item['partyId']] = $row;
        }
        $out = [];
        foreach ($rows as $id => $r) $out[] = ['id' => (string)$id, 'name' => $names[$id] ?? (string)$id] + $r;
        usort($out, fn ($a, $b) => Dec::cmp($b['total'], $a['total']));
        return ['asOf' => Accounting::iso($asOf), 'rows' => $out, 'totals' => $totals];
    }

    private static function receivablesAging(?string $asOfParam): array
    {
        $asOf = Accounting::date($asOfParam);
        $endOfDay = Accounting::addDays($asOf, 1);
        $invoices = App::orm()->invoice->findMany([
            'where' => [
                'issueDate' => ['lt' => $endOfDay],
                'OR' => [['status' => ['in' => self::BILLED]], ['status' => 'CANCELLED', 'cancelledAt' => ['gte' => $endOfDay]]],
            ],
            'select' => [
                'id' => true, 'total' => true, 'dueDate' => true, 'customerId' => true,
                'customer' => ['select' => ['name' => true]],
                'payments' => [
                    'where' => ['paidAt' => ['lt' => $endOfDay], 'OR' => [['reversedAt' => null], ['reversedAt' => ['gte' => $endOfDay]]]],
                    'select' => ['amount' => true],
                ],
            ],
        ]);
        $names = [];
        $items = [];
        foreach ($invoices as $i) {
            $names[$i['customerId']] = $i['customer']['name'];
            $items[] = ['partyId' => $i['customerId'], 'dueDate' => $i['dueDate'], 'open' => Dec::sub($i['total'], Dec::sum(array_column($i['payments'], 'amount')))];
        }
        return self::buildAging($items, $names, $asOf);
    }

    /** كشف حساب عميل: opening balance, then invoices and payments in order. */
    private static function customerStatement(string $customerId, ?string $from, ?string $to): array
    {
        $orm = App::orm();
        $customer = $orm->customer->findUnique(['where' => ['id' => $customerId], 'select' => ['id' => true, 'code' => true, 'name' => true, 'taxNumber' => true]]);
        if (!$customer) throw HttpException::notFound('Customer not found');
        ['start' => $start, 'end' => $end] = Accounting::dayWindow($from, $to, 90);
        $endOfDay = Accounting::addDays($end, 1);
        $invoices = $orm->invoice->findMany([
            'where' => ['customerId' => $customerId, 'status' => ['in' => self::BILLED], 'issueDate' => ['lt' => $endOfDay]],
            'select' => ['id' => true, 'reference' => true, 'issueDate' => true, 'dueDate' => true, 'total' => true],
        ]);
        $payments = $orm->payment->findMany([
            'where' => ['invoice' => ['customerId' => $customerId, 'status' => ['in' => self::BILLED]], 'reversedAt' => null, 'paidAt' => ['lt' => $endOfDay]],
            'select' => ['id' => true, 'amount' => true, 'paidAt' => true, 'method' => true, 'reference' => true, 'invoice' => ['select' => ['reference' => true]]],
        ]);
        $opening = '0';
        $movements = [];
        foreach ($invoices as $inv) {
            if ($inv['issueDate'] < $start) {
                $opening = Dec::add($opening, $inv['total']);
            } else {
                $movements[] = ['date' => $inv['issueDate'], 'kind' => 'INVOICE', 'id' => $inv['id'], 'reference' => $inv['reference'],
                    'description' => 'Due ' . Accounting::iso($inv['dueDate']), 'debit' => $inv['total'], 'credit' => '0'];
            }
        }
        foreach ($payments as $p) {
            if ($p['paidAt'] < $start) {
                $opening = Dec::sub($opening, $p['amount']);
            } else {
                $movements[] = ['date' => $p['paidAt'], 'kind' => 'PAYMENT', 'id' => $p['id'], 'reference' => $p['reference'] ?: $p['invoice']['reference'],
                    'description' => "{$p['method']} · {$p['invoice']['reference']}", 'debit' => '0', 'credit' => $p['amount']];
            }
        }
        usort($movements, fn ($a, $b) => $a['date']->getTimestamp() <=> $b['date']->getTimestamp());
        $running = $opening;
        $debits = '0';
        $credits = '0';
        $lines = [];
        foreach ($movements as $m) {
            $running = Dec::sub(Dec::add($running, $m['debit']), $m['credit']);
            $debits = Dec::add($debits, $m['debit']);
            $credits = Dec::add($credits, $m['credit']);
            $lines[] = $m + ['balance' => $running];
        }
        return [
            'customer' => $customer, 'from' => Accounting::iso($start), 'to' => Accounting::iso($end), 'opening' => $opening,
            'debits' => $debits, 'credits' => $credits, 'closing' => $running, 'lines' => $lines,
        ];
    }

    // ======================================================================
    // Payables
    // ======================================================================

    private static function billTotals(array $lines, string $taxRate): array
    {
        $priced = array_map(fn ($l) => Dec::round(Dec::mul(Dec::norm($l['quantity']), Dec::norm($l['unitCost']))), $lines);
        $subtotal = Dec::sum($priced);
        $taxTotal = Dec::round(Dec::div(Dec::mul($subtotal, $taxRate), 100));
        return ['lineTotals' => $priced, 'subtotal' => $subtotal, 'taxRate' => Dec::norm($taxRate), 'taxTotal' => $taxTotal, 'total' => Dec::add($subtotal, $taxTotal)];
    }

    private static function billStatusFor(string $total, string $paid): string
    {
        if (Dec::gte($paid, $total)) return 'PAID';
        if (Dec::gt($paid, 0)) return 'PARTIALLY_PAID';
        return 'POSTED';
    }

    private static function listBills(array $q): array
    {
        $p = Page::from($q);
        $enums = (require dirname(__DIR__) . '/Generated/schema.php')['enums'];
        $where = [];
        if (!empty($q['status']) && in_array($q['status'], $enums['SupplierBillStatus'], true)) $where['status'] = $q['status'];
        if (!empty($q['supplierId'])) $where['supplierId'] = $q['supplierId'];
        if ($p->q !== null) {
            $where['OR'] = [['reference' => ['contains' => $p->q]], ['supplierInvoiceNo' => ['contains' => $p->q]], ['supplier' => ['name' => ['contains' => $p->q]]]];
        }
        $orm = App::orm();
        $items = $orm->supplierBill->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => [['billDate' => 'desc'], ['createdAt' => 'desc']],
            'include' => [
                'supplier' => ['select' => ['id' => true, 'code' => true, 'name' => true]],
                'purchaseOrder' => ['select' => ['id' => true, 'reference' => true]],
            ],
        ]);
        return $p->envelope($items, $orm->supplierBill->count(['where' => $where]));
    }

    private static function findBill(string $id): array
    {
        $bill = App::orm()->supplierBill->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'supplier' => true,
                'purchaseOrder' => ['select' => ['id' => true, 'reference' => true]],
                'branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                'createdBy' => ['select' => ['id' => true, 'fullName' => true]],
                'lines' => [
                    'include' => [
                        'ledgerAccount' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                        'purchaseOrderLine' => ['select' => ['id' => true, 'unitCost' => true, 'product' => true]],
                        'project' => ['select' => ['id' => true, 'reference' => true]],
                    ],
                    'orderBy' => ['id' => 'asc'],
                ],
                'allocations' => ['include' => ['payment' => ['select' => ['id' => true, 'reference' => true, 'paidAt' => true, 'method' => true, 'voidedAt' => true]]]],
            ],
        ]);
        if (!$bill) throw HttpException::notFound('Supplier bill not found');
        $bill['attachmentUrl'] = $bill['attachmentUrl'] ? App::storage()->resolveUrl($bill['attachmentUrl']) : null;
        return $bill;
    }

    /** PO lines with what may still be billed: received - already billed. */
    private static function billable(?string $purchaseOrderId): array
    {
        $order = $purchaseOrderId ? App::orm()->purchaseOrder->findUnique([
            'where' => ['id' => $purchaseOrderId],
            'include' => [
                'supplier' => ['select' => ['id' => true, 'name' => true, 'paymentTermsDays' => true]],
                'lines' => ['include' => ['product' => true], 'orderBy' => ['id' => 'asc']],
            ],
        ]) : null;
        if (!$order) throw HttpException::notFound('Purchase order not found');
        return [
            'id' => $order['id'], 'reference' => $order['reference'], 'supplier' => $order['supplier'], 'branchId' => $order['branchId'], 'taxRate' => $order['taxRate'],
            'lines' => array_map(fn ($l) => [
                'id' => $l['id'], 'product' => $l['product'], 'description' => $l['description'], 'quantity' => $l['quantity'],
                'receivedQuantity' => $l['receivedQuantity'], 'billedQuantity' => $l['billedQuantity'], 'unitCost' => $l['unitCost'],
                'billable' => Dec::sub($l['receivedQuantity'], $l['billedQuantity']),
            ], $order['lines']),
        ];
    }

    private static function prepareBill(array $dto, ?string $selfId = null): array
    {
        $orm = App::orm();
        $supplier = $orm->supplier->findUnique(['where' => ['id' => $dto['supplierId']]]);
        if (!$supplier || !$supplier['isActive']) throw HttpException::badRequest('Supplier is not active');

        $invoiceNo = trim($dto['supplierInvoiceNo']);
        $dupWhere = ['supplierId' => $dto['supplierId'], 'supplierInvoiceNo' => $invoiceNo];
        if ($selfId) $dupWhere['id'] = ['not' => $selfId];
        $duplicate = $orm->supplierBill->findFirst(['where' => $dupWhere, 'select' => ['reference' => true]]);
        if ($duplicate) throw HttpException::badRequest("This supplier invoice is already entered as {$duplicate['reference']}");

        $poLineIds = [];
        if (!empty($dto['purchaseOrderId'])) {
            $order = $orm->purchaseOrder->findUnique(['where' => ['id' => $dto['purchaseOrderId']], 'include' => ['lines' => ['select' => ['id' => true]]]]);
            if (!$order) throw HttpException::badRequest('Purchase order not found');
            if ($order['supplierId'] !== $dto['supplierId']) throw HttpException::badRequest('The order is from a different supplier');
            $poLineIds = array_fill_keys(array_column($order['lines'], 'id'), true);
        }
        $materials = $orm->ledgerAccount->findUnique(['where' => ['systemKey' => 'PURCHASES_MATERIALS'], 'select' => ['id' => true]]);
        $lines = [];
        foreach ($dto['lines'] as $l) {
            if (!empty($l['purchaseOrderLineId']) && !isset($poLineIds[$l['purchaseOrderLineId']])) {
                throw HttpException::badRequest('A bill line names an order line from another order');
            }
            $ledgerAccountId = $l['ledgerAccountId'] ?? (!empty($l['purchaseOrderLineId']) ? ($materials['id'] ?? null) : null);
            if (!$ledgerAccountId) throw HttpException::badRequest('Choose the account each non-order line is charged to');
            $lines[] = ['ledgerAccountId' => $ledgerAccountId] + $l;
        }
        $accountIds = array_values(array_unique(array_column($lines, 'ledgerAccountId')));
        $accounts = $orm->ledgerAccount->findMany(['where' => ['id' => ['in' => $accountIds]]]);
        foreach ($accounts as $a) {
            if (!$a['isActive'] || !$a['isPostable']) throw HttpException::badRequest("{$a['code']} does not accept postings");
            if ($a['type'] !== 'EXPENSE' && $a['type'] !== 'ASSET') throw HttpException::badRequest("{$a['code']}: a bill is charged to expense or asset accounts");
            if ($a['systemKey'] === 'AR' || $a['systemKey'] === 'CASH_DEFAULT') throw HttpException::badRequest("{$a['code']} cannot be charged on a bill");
        }
        if (count($accounts) !== count($accountIds)) throw HttpException::badRequest('Ledger account not found');

        $totals = self::billTotals($lines, Dec::norm($dto['taxRate'] ?? 0));
        $billDate = Accounting::date($dto['billDate']);
        $dueDate = !empty($dto['dueDate']) ? Accounting::date($dto['dueDate']) : Accounting::addDays($billDate, (int)($supplier['paymentTermsDays'] ?? 30));
        if ($dueDate < $billDate) throw HttpException::badRequest('The due date is before the bill date');
        $create = [];
        foreach ($lines as $i => $l) {
            $create[] = [
                'description' => $l['description'], 'purchaseOrderLineId' => $l['purchaseOrderLineId'] ?? null, 'ledgerAccountId' => $l['ledgerAccountId'],
                'projectId' => $l['projectId'] ?? null, 'quantity' => Dec::norm($l['quantity']), 'unitCost' => Dec::norm($l['unitCost']), 'lineTotal' => $totals['lineTotals'][$i],
            ];
        }
        return [
            'supplierId' => $dto['supplierId'], 'supplierInvoiceNo' => $invoiceNo, 'purchaseOrderId' => $dto['purchaseOrderId'] ?? null,
            'branchId' => $dto['branchId'] ?? null, 'billDate' => $billDate, 'dueDate' => $dueDate, 'notes' => $dto['notes'] ?? null,
            'attachmentUrl' => $dto['attachmentKey'] ?? null, 'subtotal' => $totals['subtotal'], 'taxRate' => $totals['taxRate'],
            'taxTotal' => $totals['taxTotal'], 'total' => $totals['total'], 'lines' => ['create' => $create],
        ];
    }

    private static function createBill(array $dto, array $user): array
    {
        $prepared = self::prepareBill($dto);
        return App::orm()->transaction(function (Orm $tx) use ($prepared, $user) {
            $reference = self::ledger()->nextReference($tx, 'BILL');
            return $tx->supplierBill->create(['data' => ['reference' => $reference] + $prepared + ['createdById' => $user['sub']], 'include' => ['lines' => true]]);
        });
    }

    private static function updateBill(string $id, array $dto): array
    {
        $current = self::findBill($id);
        if ($current['status'] !== 'DRAFT') throw HttpException::badRequest('Only a draft bill can be edited');
        $merged = [
            'supplierId' => $dto['supplierId'] ?? $current['supplierId'],
            'supplierInvoiceNo' => $dto['supplierInvoiceNo'] ?? $current['supplierInvoiceNo'],
            'billDate' => $dto['billDate'] ?? Accounting::isoInstant($current['billDate']),
            'dueDate' => $dto['dueDate'] ?? Accounting::isoInstant($current['dueDate']),
            'purchaseOrderId' => $dto['purchaseOrderId'] ?? $current['purchaseOrderId'],
            'branchId' => $dto['branchId'] ?? $current['branchId'],
            'taxRate' => $dto['taxRate'] ?? $current['taxRate'],
            'notes' => $dto['notes'] ?? $current['notes'],
            'attachmentKey' => $dto['attachmentKey'] ?? null,
            'lines' => $dto['lines'] ?? array_map(fn ($l) => [
                'description' => $l['description'], 'purchaseOrderLineId' => $l['purchaseOrderLineId'], 'ledgerAccountId' => $l['ledgerAccountId'],
                'projectId' => $l['projectId'], 'quantity' => $l['quantity'], 'unitCost' => $l['unitCost'],
            ], $current['lines']),
        ];
        $prepared = self::prepareBill($merged, $id);
        return App::orm()->transaction(function (Orm $tx) use ($id, $prepared, $dto) {
            $tx->supplierBillLine->deleteMany(['where' => ['billId' => $id]]);
            // null here is "leave as is", exactly as `undefined` was in Prisma.
            foreach (['purchaseOrderId', 'branchId', 'notes', 'attachmentUrl'] as $k) if ($prepared[$k] === null) unset($prepared[$k]);
            return $tx->supplierBill->update(['where' => ['id' => $id], 'data' => $prepared, 'include' => ['lines' => true]]);
        });
    }

    /** The 3-way match, inside the posting transaction. @param list<string> $warnings */
    private static function matchAndBill(Orm $tx, array $lines, array &$warnings): void
    {
        $perLine = [];
        foreach ($lines as $l) {
            if (!$l['purchaseOrderLineId']) continue;
            $perLine[$l['purchaseOrderLineId']] = Dec::add($perLine[$l['purchaseOrderLineId']] ?? '0', $l['quantity']);
        }
        foreach ($perLine as $lineId => $quantity) {
            $lineId = (string)$lineId;
            $poLine = $tx->purchaseOrderLine->findUnique(['where' => ['id' => $lineId], 'include' => ['product' => ['select' => ['code' => true]]]]);
            if (!$poLine) throw HttpException::badRequest('Order line not found');
            $billable = Dec::sub($poLine['receivedQuantity'], $poLine['billedQuantity']);
            if (Dec::gt($quantity, $billable)) {
                throw HttpException::badRequest("{$poLine['product']['code']}: only $billable received and not yet billed; the bill claims $quantity");
            }
            $n = $tx->purchaseOrderLine->updateMany([
                'where' => ['id' => $lineId, 'billedQuantity' => $poLine['billedQuantity']],
                'data' => ['billedQuantity' => Dec::add($poLine['billedQuantity'], $quantity)],
            ]);
            if ($n['count'] === 0) throw HttpException::conflict('Another bill was just posted against this order; reload');
            foreach ($lines as $l) {
                if ($l['purchaseOrderLineId'] === $lineId && !Dec::eq($l['unitCost'], $poLine['unitCost'])) {
                    $warnings[] = "{$poLine['product']['code']}: billed at {$l['unitCost']}, ordered at {$poLine['unitCost']}";
                }
            }
        }
    }

    private static function postBill(string $id, array $user): array
    {
        $bill = self::findBill($id);
        if ($bill['status'] !== 'DRAFT') throw HttpException::badRequest('Only a draft bill can be posted');
        $warnings = [];
        $posted = App::orm()->transaction(function (Orm $tx) use ($id, $user, $bill, &$warnings) {
            $n = $tx->supplierBill->updateMany(['where' => ['id' => $id, 'status' => 'DRAFT'], 'data' => ['status' => 'POSTED', 'postedAt' => Orm::now()]]);
            if ($n['count'] === 0) throw HttpException::conflict('The bill was just posted');
            self::matchAndBill($tx, $bill['lines'], $warnings);
            $debits = [];
            foreach ($bill['lines'] as $l) {
                $key = $l['ledgerAccountId'] . '|' . ($l['projectId'] ?? '');
                $debits[$key] = Dec::add($debits[$key] ?? '0', $l['lineTotal']);
            }
            $lines = [];
            foreach ($debits as $key => $amount) {
                [$accountId, $projectId] = explode('|', (string)$key);
                $lines[] = ['accountId' => $accountId, 'projectId' => $projectId ?: null, 'branchId' => $bill['branchId'], 'debit' => $amount];
            }
            $lines[] = ['systemKey' => 'VAT_INPUT', 'debit' => Dec::sub($bill['total'], $bill['subtotal']), 'branchId' => $bill['branchId']];
            $lines[] = ['systemKey' => 'AP', 'credit' => $bill['total'], 'supplierId' => $bill['supplierId'], 'branchId' => $bill['branchId']];
            self::ledger()->post($tx, [
                'date' => $bill['billDate'], 'memo' => "Bill {$bill['reference']} · {$bill['supplier']['name']} {$bill['supplierInvoiceNo']}",
                'sourceType' => 'SUPPLIER_BILL', 'sourceId' => $bill['id'], 'postedById' => $user['sub'], 'lines' => $lines,
            ]);
            return $tx->supplierBill->findUnique(['where' => ['id' => $id]]);
        });
        return ['bill' => $posted, 'warnings' => $warnings];
    }

    private static function voidBill(string $id, array $dto, array $user): ?array
    {
        $bill = self::findBill($id);
        if ($bill['status'] === 'VOID') throw HttpException::badRequest('This bill is already void');
        if (!Dec::isZero($bill['amountPaid'])) throw HttpException::badRequest('Void the payments against this bill before voiding it');
        $wasPosted = $bill['status'] !== 'DRAFT';
        return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user, $bill, $wasPosted) {
            $n = $tx->supplierBill->updateMany([
                'where' => ['id' => $id, 'amountPaid' => 0, 'status' => $bill['status']],
                'data' => ['status' => 'VOID', 'voidedAt' => Orm::now(), 'voidReason' => $dto['reason']],
            ]);
            if ($n['count'] === 0) throw HttpException::conflict('The bill just changed');
            if ($wasPosted) {
                foreach ($bill['lines'] as $l) {
                    if (!$l['purchaseOrderLineId']) continue;
                    $tx->purchaseOrderLine->update(['where' => ['id' => $l['purchaseOrderLineId']], 'data' => ['billedQuantity' => ['decrement' => $l['quantity']]]]);
                }
                self::ledger()->reverseSource($tx, 'SUPPLIER_BILL', $id, ['reason' => $dto['reason'], 'postedById' => $user['sub']]);
            }
            return $tx->supplierBill->findUnique(['where' => ['id' => $id]]);
        });
    }

    private static function listPayments(array $q): array
    {
        $p = Page::from($q);
        $where = [];
        if (!empty($q['supplierId'])) $where['supplierId'] = $q['supplierId'];
        if ($p->q !== null) {
            $where['OR'] = [['reference' => ['contains' => $p->q]], ['externalReference' => ['contains' => $p->q]], ['supplier' => ['name' => ['contains' => $p->q]]]];
        }
        $orm = App::orm();
        $items = $orm->supplierPayment->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => [['paidAt' => 'desc'], ['createdAt' => 'desc']],
            'include' => [
                'supplier' => ['select' => ['id' => true, 'code' => true, 'name' => true]],
                'treasuryAccount' => ['select' => ['id' => true, 'code' => true, 'name' => true]],
                'allocations' => ['include' => ['bill' => ['select' => ['id' => true, 'reference' => true, 'supplierInvoiceNo' => true]]]],
            ],
        ]);
        return $p->envelope($items, $orm->supplierPayment->count(['where' => $where]));
    }

    /** Bills of one supplier that still have something to pay, oldest due first. */
    private static function openBills(?string $supplierId): array
    {
        $where = ['status' => ['in' => self::OPEN_BILLS]];
        if ($supplierId) $where['supplierId'] = $supplierId;
        $bills = App::orm()->supplierBill->findMany([
            'where' => $where, 'orderBy' => [['dueDate' => 'asc'], ['billDate' => 'asc']],
            'select' => ['id' => true, 'reference' => true, 'supplierInvoiceNo' => true, 'billDate' => true, 'dueDate' => true, 'total' => true, 'amountPaid' => true],
        ]);
        return array_map(fn ($b) => $b + ['outstanding' => Dec::sub($b['total'], $b['amountPaid'])], $bills);
    }

    private static function createPayment(array $dto, array $user): array
    {
        $amount = Dec::round(Dec::norm($dto['amount']));
        $allocated = Dec::sum(array_map(fn ($a) => Dec::round(Dec::norm($a['amount'])), $dto['allocations']));
        if (!Dec::eq($allocated, $amount)) throw HttpException::badRequest('The payment must be allocated to bills in full');
        $ids = array_column($dto['allocations'], 'billId');
        if (count(array_unique($ids)) !== count($ids)) throw HttpException::badRequest('Each bill can appear only once');
        $paidAt = Accounting::parse($dto['paidAt']);
        if ($paidAt !== null && $paidAt->getTimestamp() > time() + 60) throw HttpException::badRequest('A payment cannot be dated in the future');
        $paidAt ??= Orm::now();

        return App::orm()->transaction(function (Orm $tx) use ($dto, $user, $amount, $paidAt) {
            $treasury = self::ledger()->treasuryLedger($tx, $dto['treasuryAccountId']);
            foreach ($dto['allocations'] as $a) {
                $bill = $tx->supplierBill->findUnique(['where' => ['id' => $a['billId']]]);
                if (!$bill || $bill['supplierId'] !== $dto['supplierId']) throw HttpException::badRequest('A bill does not belong to this supplier');
                if (!in_array($bill['status'], self::OPEN_BILLS, true)) throw HttpException::badRequest("Bill {$bill['reference']} is not open for payment");
                $share = Dec::round(Dec::norm($a['amount']));
                $outstanding = Dec::sub($bill['total'], $bill['amountPaid']);
                if (Dec::gt($share, $outstanding)) throw HttpException::badRequest("That is more than the $outstanding outstanding on {$bill['reference']}");
                $paid = Dec::add($bill['amountPaid'], $share);
                $n = $tx->supplierBill->updateMany([
                    'where' => ['id' => $bill['id'], 'amountPaid' => $bill['amountPaid']],
                    'data' => ['amountPaid' => $paid, 'status' => self::billStatusFor($bill['total'], $paid)],
                ]);
                if ($n['count'] === 0) throw HttpException::conflict("Bill {$bill['reference']} was just paid by someone else; reload");
            }
            $reference = self::ledger()->nextReference($tx, 'SPAY');
            $data = [
                'reference' => $reference, 'supplierId' => $dto['supplierId'], 'treasuryAccountId' => $treasury['id'], 'amount' => $amount,
                'method' => $dto['method'], 'paidAt' => $paidAt, 'recordedById' => $user['sub'],
                'allocations' => ['create' => array_map(fn ($a) => ['billId' => $a['billId'], 'amount' => Dec::round(Dec::norm($a['amount']))], $dto['allocations'])],
            ];
            foreach (['externalReference', 'notes'] as $k) if (isset($dto[$k])) $data[$k] = $dto[$k];
            $payment = $tx->supplierPayment->create(['data' => $data, 'include' => ['allocations' => true, 'supplier' => true]]);
            self::ledger()->post($tx, [
                'date' => $paidAt, 'memo' => "Payment $reference to {$payment['supplier']['name']}", 'sourceType' => 'SUPPLIER_PAYMENT',
                'sourceId' => $payment['id'], 'postedById' => $user['sub'],
                'lines' => [
                    ['systemKey' => 'AP', 'debit' => $amount, 'supplierId' => $dto['supplierId']],
                    ['accountId' => $treasury['ledgerAccountId'], 'credit' => $amount],
                ],
            ]);
            return $payment;
        });
    }

    private static function voidPayment(string $id, array $dto, array $user): ?array
    {
        $payment = App::orm()->supplierPayment->findUnique(['where' => ['id' => $id], 'include' => ['allocations' => true]]);
        if (!$payment) throw HttpException::notFound('Payment not found');
        if ($payment['voidedAt']) throw HttpException::badRequest('This payment is already void');
        return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user, $payment) {
            $n = $tx->supplierPayment->updateMany(['where' => ['id' => $id, 'voidedAt' => null], 'data' => ['voidedAt' => Orm::now(), 'voidReason' => $dto['reason']]]);
            if ($n['count'] === 0) throw HttpException::conflict('Already void');
            foreach ($payment['allocations'] as $a) {
                $bill = $tx->supplierBill->findUnique(['where' => ['id' => $a['billId']]]);
                if (!$bill) continue;
                $paid = Dec::sub($bill['amountPaid'], $a['amount']);
                $u = $tx->supplierBill->updateMany([
                    'where' => ['id' => $bill['id'], 'amountPaid' => $bill['amountPaid']],
                    'data' => ['amountPaid' => $paid, 'status' => self::billStatusFor($bill['total'], $paid)],
                ]);
                if ($u['count'] === 0) throw HttpException::conflict("Bill {$bill['reference']} just changed");
            }
            self::ledger()->reverseSource($tx, 'SUPPLIER_PAYMENT', $id, ['reason' => $dto['reason'], 'postedById' => $user['sub']]);
            return $tx->supplierPayment->findUnique(['where' => ['id' => $id]]);
        });
    }

    private static function payablesAging(?string $asOfParam): array
    {
        $asOf = Accounting::date($asOfParam);
        $endOfDay = Accounting::addDays($asOf, 1);
        $bills = App::orm()->supplierBill->findMany([
            'where' => [
                'billDate' => ['lt' => $endOfDay],
                'OR' => [['status' => ['in' => [...self::OPEN_BILLS, 'PAID']]], ['status' => 'VOID', 'voidedAt' => ['gte' => $endOfDay]]],
            ],
            'select' => [
                'id' => true, 'total' => true, 'dueDate' => true, 'supplierId' => true,
                'supplier' => ['select' => ['name' => true]],
                'allocations' => [
                    'where' => ['payment' => ['paidAt' => ['lt' => $endOfDay], 'OR' => [['voidedAt' => null], ['voidedAt' => ['gte' => $endOfDay]]]]],
                    'select' => ['amount' => true],
                ],
            ],
        ]);
        $names = [];
        $items = [];
        foreach ($bills as $b) {
            $names[$b['supplierId']] = $b['supplier']['name'];
            $items[] = ['partyId' => $b['supplierId'], 'dueDate' => $b['dueDate'], 'open' => Dec::sub($b['total'], Dec::sum(array_column($b['allocations'], 'amount')))];
        }
        return self::buildAging($items, $names, $asOf);
    }

    // ======================================================================
    // Statements
    // ======================================================================

    private static function chart(): array
    {
        return App::orm()->ledgerAccount->findMany(['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true, 'type' => true, 'parentId' => true, 'isPostable' => true]]);
    }

    /** @return array<string,string> */
    private static function signedByAccount(array $accounts, array $where): array
    {
        $types = array_column($accounts, 'type', 'id');
        $out = [];
        foreach (self::sumsByAccount($where) as $id => $s) {
            if (isset($types[$id])) $out[$id] = self::signed($types[$id], $s['debit'], $s['credit']);
        }
        return $out;
    }

    /**
     * Rolls each account's own amount up into its parents and returns the rows of one section in tree order.
     *
     * @return array{rows:list<array<string,mixed>>,total:string}
     */
    private static function rollUp(array $accounts, array $own, array $types): array
    {
        $inSection = array_values(array_filter($accounts, fn ($a) => in_array($a['type'], $types, true)));
        $ids = array_fill_keys(array_column($inSection, 'id'), true);
        $children = [];
        foreach ($inSection as $a) {
            $key = ($a['parentId'] && isset($ids[$a['parentId']])) ? $a['parentId'] : '';
            $children[$key][] = $a;
        }
        foreach ($children as &$list) usort($list, fn ($a, $b) => self::codeCmp($a['code'], $b['code']));
        unset($list);
        $rows = [];
        $walk = function (string $parentId, int $depth) use (&$walk, &$rows, $children, $own): string {
            $total = '0';
            foreach ($children[$parentId] ?? [] as $a) {
                $index = count($rows);
                $rows[] = [
                    'id' => $a['id'], 'code' => $a['code'], 'nameAr' => $a['nameAr'], 'nameEn' => $a['nameEn'],
                    'depth' => $depth, 'isPostable' => $a['isPostable'], 'amount' => '0',
                ];
                $sub = $walk($a['id'], $depth + 1);
                $amount = Dec::add($own[$a['id']] ?? '0', $sub);
                $hasChildren = count($rows) > $index + 1;
                if (Dec::isZero($amount) && !$hasChildren) array_splice($rows, $index, 1);
                else $rows[$index]['amount'] = $amount;
                $total = Dec::add($total, $amount);
            }
            return $total;
        };
        $total = $walk('', 0);
        return ['rows' => $rows, 'total' => $total];
    }

    private static function profitAndLoss(?string $from, ?string $to, ?string $branchId): array
    {
        ['start' => $start, 'end' => $end] = Accounting::dayWindow($from, $to, 30);
        $accounts = self::chart();
        $where = ['entry' => ['date' => ['gte' => $start, 'lte' => $end]]];
        if ($branchId) $where['branchId'] = $branchId;
        $own = self::signedByAccount($accounts, $where);
        $income = self::rollUp($accounts, $own, ['INCOME']);
        $expenses = self::rollUp($accounts, $own, ['EXPENSE']);
        return [
            'from' => Accounting::iso($start), 'to' => Accounting::iso($end),
            'income' => ['rows' => $income['rows'], 'total' => $income['total']],
            'expenses' => ['rows' => $expenses['rows'], 'total' => $expenses['total']],
            'netProfit' => Dec::sub($income['total'], $expenses['total']),
        ];
    }

    private static function balanceSheet(?string $asOfParam): array
    {
        $asOf = Accounting::date($asOfParam);
        $accounts = self::chart();
        $own = self::signedByAccount($accounts, ['entry' => ['date' => ['lte' => $asOf]]]);
        $assets = self::rollUp($accounts, $own, ['ASSET']);
        $liabilities = self::rollUp($accounts, $own, ['LIABILITY']);
        $equity = self::rollUp($accounts, $own, ['EQUITY']);
        // No closing entries are posted, so profit to date is shown as a virtual equity line.
        $earnings = Dec::sub(self::rollUp($accounts, $own, ['INCOME'])['total'], self::rollUp($accounts, $own, ['EXPENSE'])['total']);
        $le = Dec::add(Dec::add($liabilities['total'], $equity['total']), $earnings);
        return [
            'asOf' => Accounting::iso($asOf),
            'assets' => ['rows' => $assets['rows'], 'total' => $assets['total']],
            'liabilities' => ['rows' => $liabilities['rows'], 'total' => $liabilities['total']],
            'equity' => ['rows' => $equity['rows'], 'total' => $equity['total']],
            'currentEarnings' => $earnings,
            'liabilitiesAndEquity' => $le,
            'balanced' => Dec::eq($assets['total'], $le),
        ];
    }

    private static function trialBalance(?string $from, ?string $to): array
    {
        ['start' => $start, 'end' => $end] = Accounting::dayWindow($from, $to, 30);
        $accounts = self::chart();
        $period = self::sumsByAccount(['entry' => ['date' => ['gte' => $start, 'lte' => $end]]]);
        $closing = self::sumsByAccount(['entry' => ['date' => ['lte' => $end]]]);
        $totals = ['debit' => '0', 'credit' => '0', 'closingDebit' => '0', 'closingCredit' => '0'];
        $list = array_values(array_filter($accounts, fn ($a) => isset($period[$a['id']]) || isset($closing[$a['id']])));
        usort($list, fn ($a, $b) => self::codeCmp($a['code'], $b['code']));
        $rows = [];
        foreach ($list as $a) {
            $p = $period[$a['id']] ?? ['debit' => '0', 'credit' => '0'];
            $c = $closing[$a['id']] ?? ['debit' => '0', 'credit' => '0'];
            $net = Dec::sub($c['debit'], $c['credit']);
            $closingDebit = Dec::gt($net, 0) ? $net : '0';
            $closingCredit = Dec::lt($net, 0) ? Dec::neg($net) : '0';
            $totals['debit'] = Dec::add($totals['debit'], $p['debit']);
            $totals['credit'] = Dec::add($totals['credit'], $p['credit']);
            $totals['closingDebit'] = Dec::add($totals['closingDebit'], $closingDebit);
            $totals['closingCredit'] = Dec::add($totals['closingCredit'], $closingCredit);
            $row = [
                'id' => $a['id'], 'code' => $a['code'], 'nameAr' => $a['nameAr'], 'nameEn' => $a['nameEn'], 'type' => $a['type'],
                'debit' => $p['debit'], 'credit' => $p['credit'], 'closingDebit' => $closingDebit, 'closingCredit' => $closingCredit,
            ];
            if ($row['debit'] !== '0' || $row['credit'] !== '0' || $row['closingDebit'] !== '0' || $row['closingCredit'] !== '0') $rows[] = $row;
        }
        return [
            'from' => Accounting::iso($start), 'to' => Accounting::iso($end), 'rows' => $rows, 'totals' => $totals,
            'balanced' => Dec::eq($totals['debit'], $totals['credit']) && Dec::eq($totals['closingDebit'], $totals['closingCredit']),
        ];
    }

    /** Cash-flow summary, direct method: every movement on a cash or bank account in the window, grouped by cause. */
    private static function cashFlow(?string $from, ?string $to): array
    {
        ['start' => $start, 'end' => $end] = Accounting::dayWindow($from, $to, 30);
        $orm = App::orm();
        $treasury = $orm->treasuryAccount->findMany(['select' => ['id' => true, 'code' => true, 'name' => true, 'ledgerAccountId' => true], 'orderBy' => ['code' => 'asc']]);
        $ledgerIds = array_column($treasury, 'ledgerAccountId');
        $openingSums = self::sumsByAccount(['accountId' => ['in' => $ledgerIds], 'entry' => ['date' => ['lt' => $start]]]);
        $closingSums = self::sumsByAccount(['accountId' => ['in' => $ledgerIds], 'entry' => ['date' => ['lte' => $end]]]);
        $lines = $orm->journalLine->findMany([
            'where' => ['accountId' => ['in' => $ledgerIds], 'entry' => ['date' => ['gte' => $start, 'lte' => $end]]],
            'select' => ['debit' => true, 'credit' => true, 'entry' => ['select' => ['sourceType' => true]]],
        ]);
        $bal = fn (array $m, string $id) => isset($m[$id]) ? Dec::sub($m[$id]['debit'], $m[$id]['credit']) : '0';
        $bySource = [];
        foreach ($lines as $l) {
            $k = $l['entry']['sourceType'];
            $bySource[$k] = Dec::sub(Dec::add($bySource[$k] ?? '0', $l['debit']), $l['credit']);
        }
        $pick = function (string ...$kinds) use ($bySource): string {
            $s = '0';
            foreach ($kinds as $k) $s = Dec::add($s, $bySource[$k] ?? '0');
            return $s;
        };
        $collections = $pick('CUSTOMER_PAYMENT');
        $supplierPayments = $pick('SUPPLIER_PAYMENT');
        $expensePayments = $pick('EXPENSE_PAYMENT');
        $operating = Dec::add(Dec::add($collections, $supplierPayments), $expensePayments);
        $other = $pick('MANUAL', 'OPENING_BALANCE', 'REVERSAL', 'INVOICE', 'SUPPLIER_BILL', 'EXPENSE');
        $transfers = $pick('TREASURY_TRANSFER');
        $accounts = [];
        $opening = '0';
        $closing = '0';
        foreach ($treasury as $t) {
            $o = $bal($openingSums, $t['ledgerAccountId']);
            $c = $bal($closingSums, $t['ledgerAccountId']);
            $accounts[] = ['id' => $t['id'], 'code' => $t['code'], 'name' => $t['name'], 'opening' => $o, 'closing' => $c];
            $opening = Dec::add($opening, $o);
            $closing = Dec::add($closing, $c);
        }
        return [
            'from' => Accounting::iso($start), 'to' => Accounting::iso($end), 'collections' => $collections, 'supplierPayments' => $supplierPayments,
            'expensePayments' => $expensePayments, 'operating' => $operating, 'other' => $other, 'transfers' => $transfers,
            'netChange' => Dec::add(Dec::add($operating, $other), $transfers), 'opening' => $opening, 'closing' => $closing, 'accounts' => $accounts,
        ];
    }

    /** The finance home: cash, receivables, payables, claims, profit. */
    private static function overview(): array
    {
        $orm = App::orm();
        $today = Accounting::date();
        $in7 = Accounting::addDays($today, 8);
        $treasury = self::cashFlow(Accounting::iso($today), Accounting::iso($today));
        $receivables = $orm->invoice->findMany(['where' => ['status' => ['in' => ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE']]], 'select' => ['total' => true, 'amountPaid' => true, 'dueDate' => true]]);
        $bills = $orm->supplierBill->findMany(['where' => ['status' => ['in' => self::OPEN_BILLS]], 'select' => ['total' => true, 'amountPaid' => true, 'dueDate' => true]]);
        $pending = $orm->expense->aggregate(['where' => ['status' => 'PENDING_APPROVAL'], '_sum' => ['amount' => true], '_count' => true]);
        $pnl = self::profitAndLoss(Accounting::iso(Accounting::monthStart($today)), Accounting::iso($today), null);
        $sum = function (array $rows, ?callable $filter = null): string {
            $t = '0';
            foreach ($rows as $r) if (!$filter || $filter($r['dueDate'])) $t = Dec::add($t, Dec::sub($r['total'], $r['amountPaid']));
            return $t;
        };
        return [
            'cashPosition' => $treasury['closing'],
            'treasury' => $treasury['accounts'],
            'receivables' => $sum($receivables),
            'receivablesOverdue' => $sum($receivables, fn ($d) => $d < $today),
            'payables' => $sum($bills),
            'payablesDueIn7Days' => $sum($bills, fn ($d) => $d < $in7),
            'expensesAwaitingApproval' => ['count' => $pending['_count'], 'amount' => $pending['_sum']['amount'] ?? '0'],
            'netProfitMonthToDate' => $pnl['netProfit'],
        ];
    }

    // ======================================================================
    // Routes
    // ======================================================================

    public static function register(Router $r): void
    {
        $any = 'opt|any';

        // --- accounts
        $accountBase = [
            'nameAr' => 'req|string|min:2|max:191', 'nameEn' => 'req|string|min:2|max:191', 'type' => 'req|enum:LedgerAccountType',
            'parentId' => 'opt|uuid', 'isPostable' => 'opt|bool',
        ];
        $r->get('/finance/accounts', fn (Request $req) => self::accountsTree($req->query['asOf'] ?? null), ['perm' => ['finance.view'], 'query' => ['asOf' => $any]]);
        $r->post('/finance/accounts', fn (Request $req) => self::createAccount($req->body), ['perm' => ['finance.manageLedger'], 'body' => ['code' => 'req|string'] + $accountBase]);
        $r->patch('/finance/accounts/:id', fn (Request $req) => self::updateAccount($req->param('id'), $req->body), [
            'perm' => ['finance.manageLedger'],
            'body' => [
                'code' => 'opt|string', 'nameAr' => 'opt|string|min:2|max:191', 'nameEn' => 'opt|string|min:2|max:191', 'type' => 'opt|enum:LedgerAccountType',
                'parentId' => 'opt|uuid', 'isPostable' => 'opt|bool', 'isActive' => 'opt|bool',
            ],
        ]);
        $r->get('/finance/accounts/:id/ledger', fn (Request $req) => self::accountLedger($req->param('id'), $req->query['from'] ?? null, $req->query['to'] ?? null), [
            'perm' => ['finance.view'], 'query' => ['from' => $any, 'to' => $any],
        ]);

        // --- treasury
        $r->get('/finance/treasury', fn () => self::treasuryList(), ['perm' => ['finance.view']]);
        $r->get('/finance/treasury/options', fn () => self::treasuryOptions());
        $treasuryBase = [
            'code' => 'req|string', 'name' => 'req|string|min:2|max:120', 'kind' => 'req|enum:TreasuryAccountKind', 'bankName' => 'opt|string|max:120',
            'accountNumber' => 'opt|string|max:60', 'iban' => 'opt|string|max:40', 'branchId' => 'opt|uuid', 'openingBalance' => 'opt|num|min:0', 'openingDate' => 'opt|date',
        ];
        $r->post('/finance/treasury', fn (Request $req) => self::createTreasury($req->body, $req->user), ['perm' => ['finance.manageTreasury'], 'body' => $treasuryBase]);
        $r->post('/finance/treasury/transfers', fn (Request $req) => self::transfer($req->body, $req->user), [
            'perm' => ['finance.manageTreasury'],
            'body' => ['fromId' => 'req|uuid', 'toId' => 'req|uuid', 'amount' => 'req|num|min:0.01', 'date' => 'req|date', 'memo' => 'opt|string|max:160'],
        ]);
        $r->patch('/finance/treasury/:id', fn (Request $req) => self::updateTreasury($req->param('id'), $req->body), [
            'perm' => ['finance.manageTreasury'],
            'body' => array_map(fn ($rule) => str_replace('req|', 'opt|', $rule), $treasuryBase) + ['isActive' => 'opt|bool'],
        ]);
        $r->get('/finance/treasury/:id/statement', fn (Request $req) => self::treasuryStatement($req->param('id'), $req->query['from'] ?? null, $req->query['to'] ?? null), [
            'perm' => ['finance.view'], 'query' => ['from' => $any, 'to' => $any],
        ]);

        // --- journals and settings
        $r->get('/finance/journals', fn (Request $req) => self::journalsList($req->query), [
            'perm' => ['finance.view'], 'query' => Page::RULES + ['sourceType' => $any, 'from' => $any, 'to' => $any],
        ]);
        $r->get('/finance/journals/:id', fn (Request $req) => self::journalOne($req->param('id')), ['perm' => ['finance.view']]);
        $r->post('/finance/journals', fn (Request $req) => self::createManual($req->body, $req->user), [
            'perm' => ['finance.manageLedger'],
            'body' => [
                'date' => 'req|date', 'memo' => 'req|string|min:3|max:191',
                'lines' => ['req|arr|min:2', 'of' => [
                    'accountId' => 'req|uuid', 'debit' => 'opt|num|min:0', 'credit' => 'opt|num|min:0', 'description' => 'opt|string|max:191',
                    'branchId' => 'opt|uuid', 'projectId' => 'opt|uuid',
                ]],
            ],
        ]);
        $r->post('/finance/journals/:id/reverse', fn (Request $req) => self::reverseJournal($req->param('id'), $req->body, $req->user), [
            'perm' => ['finance.manageLedger'], 'body' => ['reason' => 'req|string|min:3|max:160', 'date' => 'opt|date'],
        ]);
        $r->get('/finance/settings', fn () => self::settings(), ['perm' => ['finance.view']]);
        $r->patch('/finance/settings', fn (Request $req) => self::updateSettings($req->body), [
            'perm' => ['finance.closeBooks'], 'body' => ['booksClosedThrough' => 'opt|date', 'expenseApprovalLimit' => 'opt|num|min:0'],
        ]);
        $r->post('/finance/backfill', fn (Request $req) => self::backfill($req->user), ['perm' => ['finance.closeBooks']]);

        // --- receivables
        $r->get('/finance/receivables/aging', fn (Request $req) => self::receivablesAging($req->query['asOf'] ?? null), ['perm' => ['finance.receivables'], 'query' => ['asOf' => $any]]);
        $r->get('/finance/receivables/customers/:id/statement', fn (Request $req) => self::customerStatement($req->param('id'), $req->query['from'] ?? null, $req->query['to'] ?? null), [
            'perm' => ['finance.receivables'], 'query' => ['from' => $any, 'to' => $any],
        ]);

        // --- payables
        $r->get('/finance/payables/bills', fn (Request $req) => self::listBills($req->query), [
            'perm' => ['finance.payables'], 'query' => Page::RULES + ['status' => $any, 'supplierId' => $any],
        ]);
        $r->get('/finance/payables/bills/:id', fn (Request $req) => self::findBill($req->param('id')), ['perm' => ['finance.payables']]);
        $r->get('/finance/payables/billable', fn (Request $req) => self::billable($req->query['purchaseOrderId'] ?? null), ['perm' => ['finance.payables'], 'query' => ['purchaseOrderId' => $any]]);
        $r->get('/finance/payables/open-bills', fn (Request $req) => self::openBills($req->query['supplierId'] ?? null), ['perm' => ['finance.payables'], 'query' => ['supplierId' => $any]]);
        $r->post('/finance/payables/bills', fn (Request $req) => self::createBill($req->body, $req->user), [
            'perm' => ['finance.manageBills'],
            'body' => [
                'supplierId' => 'req|uuid', 'supplierInvoiceNo' => 'req|string|min:1|max:60', 'billDate' => 'req|date', 'dueDate' => 'opt|date',
                'purchaseOrderId' => 'opt|uuid', 'branchId' => 'opt|uuid', 'taxRate' => 'opt|num|min:0|max:100', 'notes' => 'opt|string|max:2000',
                'attachmentKey' => 'opt|string|max:191',
                'lines' => ['req|arr|min:1', 'of' => [
                    'description' => 'req|string|min:1|max:191', 'purchaseOrderLineId' => 'opt|uuid', 'ledgerAccountId' => 'opt|uuid', 'projectId' => 'opt|uuid',
                    'quantity' => 'req|num|min:0.001', 'unitCost' => 'req|num|min:0',
                ]],
            ],
        ]);
        $r->patch('/finance/payables/bills/:id', fn (Request $req) => self::updateBill($req->param('id'), $req->body), [
            'perm' => ['finance.manageBills'],
            'body' => [
                'supplierId' => 'opt|uuid', 'supplierInvoiceNo' => 'opt|string|min:1|max:60', 'billDate' => 'opt|date', 'dueDate' => 'opt|date',
                'purchaseOrderId' => 'opt|uuid', 'branchId' => 'opt|uuid', 'taxRate' => 'opt|num|min:0|max:100', 'notes' => 'opt|string|max:2000',
                'attachmentKey' => 'opt|string|max:191',
                'lines' => ['opt|arr|min:1', 'of' => [
                    'description' => 'req|string|min:1|max:191', 'purchaseOrderLineId' => 'opt|uuid', 'ledgerAccountId' => 'opt|uuid', 'projectId' => 'opt|uuid',
                    'quantity' => 'req|num|min:0.001', 'unitCost' => 'req|num|min:0',
                ]],
            ],
        ]);
        $r->post('/finance/payables/bills/:id/post', fn (Request $req) => self::postBill($req->param('id'), $req->user), ['perm' => ['finance.manageBills']]);
        $r->post('/finance/payables/bills/:id/void', fn (Request $req) => self::voidBill($req->param('id'), $req->body, $req->user), [
            'perm' => ['finance.manageBills'], 'body' => ['reason' => 'req|string|min:3|max:160'],
        ]);
        $r->get('/finance/payables/payments', fn (Request $req) => self::listPayments($req->query), ['perm' => ['finance.payables'], 'query' => Page::RULES + ['supplierId' => $any]]);
        $r->post('/finance/payables/payments', fn (Request $req) => self::createPayment($req->body, $req->user), [
            'perm' => ['finance.paySuppliers'],
            'body' => [
                'supplierId' => 'req|uuid', 'treasuryAccountId' => 'req|uuid', 'amount' => 'req|num|min:0.01', 'method' => 'req|enum:PaymentMethod',
                'paidAt' => 'req|date', 'externalReference' => 'opt|string|max:60', 'notes' => 'opt|string|max:191',
                'allocations' => ['req|arr|min:1', 'of' => ['billId' => 'req|uuid', 'amount' => 'req|num|min:0.01']],
            ],
        ]);
        $r->post('/finance/payables/payments/:id/void', fn (Request $req) => self::voidPayment($req->param('id'), $req->body, $req->user), [
            'perm' => ['finance.paySuppliers'], 'body' => ['reason' => 'req|string|min:3|max:160'],
        ]);
        $r->get('/finance/payables/aging', fn (Request $req) => self::payablesAging($req->query['asOf'] ?? null), ['perm' => ['finance.payables'], 'query' => ['asOf' => $any]]);

        // --- statements
        $r->get('/finance/overview', fn () => self::overview(), ['perm' => ['finance.view']]);
        $r->get('/finance/statements/profit-and-loss', fn (Request $req) => self::profitAndLoss($req->query['from'] ?? null, $req->query['to'] ?? null, $req->query['branchId'] ?? null), [
            'perm' => ['finance.statements'], 'query' => ['from' => $any, 'to' => $any, 'branchId' => $any],
        ]);
        $r->get('/finance/statements/balance-sheet', fn (Request $req) => self::balanceSheet($req->query['asOf'] ?? null), ['perm' => ['finance.statements'], 'query' => ['asOf' => $any]]);
        $r->get('/finance/statements/trial-balance', fn (Request $req) => self::trialBalance($req->query['from'] ?? null, $req->query['to'] ?? null), [
            'perm' => ['finance.statements'], 'query' => ['from' => $any, 'to' => $any],
        ]);
        $r->get('/finance/statements/cash-flow', fn (Request $req) => self::cashFlow($req->query['from'] ?? null, $req->query['to'] ?? null), [
            'perm' => ['finance.statements'], 'query' => ['from' => $any, 'to' => $any],
        ]);
    }
}
