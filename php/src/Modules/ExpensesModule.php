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
 * Expense claims (§2, §17) and their approval, plus the operating revenue vs
 * expenses report. Nobody approves their own claim (senior management
 * excepted); a claim above the company limit needs senior management.
 */
final class ExpensesModule
{
    private static function ledger(): Ledger
    {
        return App::service(Ledger::class);
    }

    private static function find(string $id): array
    {
        return App::orm()->expense->findUnique(['where' => ['id' => $id]]) ?? throw HttpException::notFound('Expense not found');
    }

    private static function assertNotOwn(array $expense, array $user): void
    {
        if ($expense['recordedById'] === $user['sub'] && $user['role'] !== 'SENIOR_MANAGEMENT') {
            throw HttpException::forbidden('You cannot decide your own expense claim');
        }
    }

    private static function assertWithinLimit(string $amount, array $user): void
    {
        if ($user['role'] === 'SENIOR_MANAGEMENT') return;
        $settings = App::orm()->companySettings->findUnique(['where' => ['id' => 'singleton'], 'select' => ['expenseApprovalLimit' => true]]);
        $limit = $settings['expenseApprovalLimit'] ?? null;
        if ($limit !== null && Dec::gt($amount, $limit)) {
            throw HttpException::forbidden("Claims above $limit need senior management approval");
        }
    }

    private static function assertCampaign(string $category, ?string $campaignId): void
    {
        if (!$campaignId) return;
        if ($category !== 'MARKETING') throw HttpException::badRequest('Only a marketing expense can be charged to a campaign');
        if (!App::orm()->marketingCampaign->findUnique(['where' => ['id' => $campaignId]])) throw HttpException::notFound('Campaign not found');
    }

    private static function assertExpenseAccount(string $id): void
    {
        $account = App::orm()->ledgerAccount->findUnique(['where' => ['id' => $id]]);
        if (!$account || !$account['isActive'] || !$account['isPostable']) throw HttpException::badRequest('That account does not accept postings');
        if ($account['type'] !== 'EXPENSE' && $account['type'] !== 'ASSET') throw HttpException::badRequest('An expense is charged to an expense or asset account');
    }

    /** The account and dimensions an expense is charged to. */
    public static function debitFor(Orm $tx, array $expense): array
    {
        $accountId = $expense['ledgerAccountId'] ?? self::ledger()->accountId($tx, Ledger::EXPENSE_CATEGORY_ACCOUNT[$expense['category']]);
        return ['accountId' => $accountId, 'branchId' => $expense['branchId'], 'projectId' => $expense['projectId']];
    }

    private static function findAll(Request $req): array
    {
        $q = $req->query;
        $p = Page::from($q);
        $seeAll = $req->can('expenses.read');
        $enums = (require dirname(__DIR__) . '/Generated/schema.php')['enums'];
        $where = [];
        if (!empty($q['category']) && in_array($q['category'], $enums['ExpenseCategory'], true)) $where['category'] = $q['category'];
        if (!empty($q['status']) && in_array($q['status'], $enums['ExpenseStatus'], true)) $where['status'] = $q['status'];
        if (!$seeAll || ($q['mine'] ?? null) === 'true') $where['recordedById'] = $req->user['sub'];
        if ($p->q !== null) {
            $where['OR'] = [['description' => ['contains' => $p->q]], ['payee' => ['contains' => $p->q]], ['reference' => ['contains' => $p->q]]];
        }
        $orm = App::orm();
        $items = $orm->expense->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize,
            'orderBy' => [['incurredOn' => 'desc'], ['createdAt' => 'desc']],
            'include' => [
                'asset' => ['select' => ['id' => true, 'code' => true, 'name' => true]],
                'project' => ['select' => ['id' => true, 'reference' => true, 'name' => true]],
                'branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                'recordedBy' => ['select' => ['id' => true, 'fullName' => true]],
                'approvedBy' => ['select' => ['id' => true, 'fullName' => true]],
                'paidFrom' => ['select' => ['id' => true, 'code' => true, 'name' => true]],
                'campaign' => ['select' => ['id' => true, 'reference' => true, 'name' => true]],
            ],
        ]);
        $total = $orm->expense->count(['where' => $where]);
        foreach ($items as &$e) $e['receiptUrl'] = $e['receiptUrl'] ? App::storage()->resolveUrl($e['receiptUrl']) : null;
        unset($e);
        return $p->envelope($items, $total);
    }

    private static function create(Request $req): array
    {
        $dto = $req->body;
        $user = $req->user;
        if ($dto['category'] === 'MATERIALS_PURCHASE') {
            throw HttpException::badRequest('Record materials purchases as a supplier bill, not an expense');
        }
        self::assertCampaign($dto['category'], $dto['campaignId'] ?? null);
        $paidFromId = $dto['paidFromId'] ?? null;
        $data = array_diff_key($dto, array_flip(['incurredOn', 'amount', 'receiptKey', 'paidFromId']));
        $data['amount'] = Dec::norm($dto['amount']);
        $data['incurredOn'] = $dto['incurredOn'];
        if (array_key_exists('receiptKey', $dto)) $data['receiptUrl'] = $dto['receiptKey'];
        $data['recordedById'] = $user['sub'];
        if (!empty($dto['ledgerAccountId'])) self::assertExpenseAccount($dto['ledgerAccountId']);

        if (!$paidFromId) {
            return App::orm()->expense->create(['data' => $data + ['status' => 'PENDING_APPROVAL']]);
        }

        // Recording something already paid skips the queue, so it needs the right to pay.
        if (!$req->can('expenses.pay')) throw HttpException::forbidden('Only finance can record a paid expense');
        self::assertWithinLimit($data['amount'], $user);
        return App::orm()->transaction(function (Orm $tx) use ($data, $paidFromId, $user) {
            $treasury = self::ledger()->treasuryLedger($tx, $paidFromId);
            $expense = $tx->expense->create(['data' => $data + [
                'status' => 'PAID', 'approvedById' => $user['sub'], 'approvedAt' => Orm::now(),
                'paidFromId' => $treasury['id'], 'paidAt' => $data['incurredOn'],
            ]]);
            self::ledger()->post($tx, [
                'date' => $expense['incurredOn'], 'memo' => "Expense: {$expense['description']}", 'sourceType' => 'EXPENSE_PAYMENT',
                'sourceId' => $expense['id'], 'postedById' => $user['sub'],
                'lines' => [
                    self::debitFor($tx, $expense) + ['debit' => $expense['amount']],
                    ['accountId' => $treasury['ledgerAccountId'], 'credit' => $expense['amount']],
                ],
            ]);
            return $expense;
        });
    }

    /** The recorder revises a pending claim, or resubmits a rejected one. */
    private static function update(Request $req): array
    {
        $id = $req->param('id');
        $dto = $req->body;
        $user = $req->user;
        $expense = self::find($id);
        if ($expense['recordedById'] !== $user['sub']) throw HttpException::forbidden('Only whoever submitted a claim can edit it');
        if ($expense['status'] !== 'PENDING_APPROVAL' && $expense['status'] !== 'REJECTED') {
            throw HttpException::badRequest('Only a pending or rejected claim can be edited');
        }
        if (($dto['category'] ?? null) === 'MATERIALS_PURCHASE') {
            throw HttpException::badRequest('Record materials purchases as a supplier bill, not an expense');
        }
        if (!empty($dto['ledgerAccountId'])) self::assertExpenseAccount($dto['ledgerAccountId']);
        if (array_key_exists('category', $dto) || array_key_exists('campaignId', $dto)) {
            self::assertCampaign($dto['category'] ?? $expense['category'], array_key_exists('campaignId', $dto) ? $dto['campaignId'] : $expense['campaignId']);
        }
        $data = array_diff_key($dto, array_flip(['incurredOn', 'amount', 'receiptKey', 'paidFromId']));
        if (isset($dto['amount'])) $data['amount'] = Dec::norm($dto['amount']);
        if (!empty($dto['incurredOn'])) $data['incurredOn'] = $dto['incurredOn'];
        if (array_key_exists('receiptKey', $dto)) $data['receiptUrl'] = $dto['receiptKey'];
        return App::orm()->expense->update([
            'where' => ['id' => $id],
            'data' => $data + ['status' => 'PENDING_APPROVAL', 'rejectedReason' => null],
        ]);
    }

    private static function approve(Request $req): array
    {
        $id = $req->param('id');
        $user = $req->user;
        $expense = self::find($id);
        if ($expense['status'] !== 'PENDING_APPROVAL') throw HttpException::badRequest('Only a pending claim can be approved');
        self::assertNotOwn($expense, $user);
        self::assertWithinLimit($expense['amount'], $user);
        return App::orm()->transaction(function (Orm $tx) use ($id, $user, $expense) {
            $n = $tx->expense->updateMany([
                'where' => ['id' => $id, 'status' => 'PENDING_APPROVAL'],
                'data' => ['status' => 'APPROVED', 'approvedById' => $user['sub'], 'approvedAt' => Orm::now()],
            ]);
            if ($n['count'] === 0) throw HttpException::conflict('The claim was just decided');
            self::ledger()->post($tx, [
                'date' => $expense['incurredOn'], 'memo' => "Expense: {$expense['description']}", 'sourceType' => 'EXPENSE',
                'sourceId' => $expense['id'], 'postedById' => $user['sub'],
                'lines' => [
                    self::debitFor($tx, $expense) + ['debit' => $expense['amount']],
                    ['systemKey' => 'EXPENSE_CLAIMS', 'credit' => $expense['amount']],
                ],
            ]);
            return $tx->expense->findUnique(['where' => ['id' => $id]]);
        });
    }

    private static function reject(Request $req): array
    {
        $id = $req->param('id');
        $expense = self::find($id);
        if ($expense['status'] !== 'PENDING_APPROVAL') throw HttpException::badRequest('Only a pending claim can be rejected');
        self::assertNotOwn($expense, $req->user);
        return App::orm()->expense->update([
            'where' => ['id' => $id],
            'data' => ['status' => 'REJECTED', 'rejectedReason' => $req->body['reason'], 'approvedById' => $req->user['sub'], 'approvedAt' => Orm::now()],
        ]);
    }

    private static function pay(Request $req): array
    {
        $id = $req->param('id');
        $dto = $req->body;
        $user = $req->user;
        $expense = self::find($id);
        if ($expense['status'] !== 'APPROVED') throw HttpException::badRequest('Only an approved claim can be paid');
        $paidAt = !empty($dto['paidAt']) ? Accounting::parse($dto['paidAt']) : Orm::now();
        if ($paidAt === null || $paidAt > Orm::now()) throw HttpException::badRequest('A payment cannot be dated in the future');
        return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user, $expense, $paidAt) {
            $treasury = self::ledger()->treasuryLedger($tx, $dto['treasuryAccountId']);
            $n = $tx->expense->updateMany([
                'where' => ['id' => $id, 'status' => 'APPROVED'],
                'data' => ['status' => 'PAID', 'paidFromId' => $treasury['id'], 'paidAt' => $paidAt],
            ]);
            if ($n['count'] === 0) throw HttpException::conflict('The claim was just paid');
            self::ledger()->post($tx, [
                'date' => $paidAt, 'memo' => "Expense paid: {$expense['description']}", 'sourceType' => 'EXPENSE_PAYMENT',
                'sourceId' => $expense['id'], 'postedById' => $user['sub'],
                'lines' => [
                    ['systemKey' => 'EXPENSE_CLAIMS', 'debit' => $expense['amount']],
                    ['accountId' => $treasury['ledgerAccountId'], 'credit' => $expense['amount']],
                ],
            ]);
            return $tx->expense->findUnique(['where' => ['id' => $id]]);
        });
    }

    /** §17: operating revenue (invoiced, net of tax) against approved/paid expenses; an operating surplus, not a profit. */
    private static function revenueAndExpenses(array $q): array
    {
        $end = Accounting::parse($q['to'] ?? null) ?? Orm::now();
        $start = Accounting::parse($q['from'] ?? null) ?? $end->modify('-30 days');
        $window = ['gte' => $start, 'lte' => $end];
        $orm = App::orm();
        $invoices = $orm->invoice->findMany(['where' => ['issueDate' => $window, 'status' => ['notIn' => ['DRAFT', 'CANCELLED']]], 'select' => ['subtotal' => true]]);
        $expenses = $orm->expense->findMany(['where' => ['incurredOn' => $window, 'status' => ['in' => ['APPROVED', 'PAID']]], 'select' => ['category' => true, 'amount' => true]]);
        $revenue = Dec::sum(array_column($invoices, 'subtotal'));
        $byCategory = [];
        $expenseTotal = '0';
        foreach ($expenses as $e) {
            $expenseTotal = Dec::add($expenseTotal, $e['amount']);
            $byCategory[$e['category']] = Dec::add($byCategory[$e['category']] ?? '0', $e['amount']);
        }
        $rows = [];
        foreach ($byCategory as $category => $amount) $rows[] = ['category' => (string)$category, 'amount' => $amount];
        usort($rows, fn ($a, $b) => Dec::cmp($b['amount'], $a['amount']));
        return [
            'from' => Accounting::isoInstant($start),
            'to' => Accounting::isoInstant($end),
            'revenue' => $revenue,
            'expenses' => $expenseTotal,
            'operatingSurplus' => Dec::sub($revenue, $expenseTotal),
            'byCategory' => $rows,
            'invoiceCount' => count($invoices),
            'expenseCount' => count($expenses),
        ];
    }

    public static function register(Router $r): void
    {
        $r->get('/expenses', fn (Request $req) => self::findAll($req), ['perm' => ['expenses.submit'], 'query' => Page::RULES + [
            'category' => 'opt|any', 'status' => 'opt|any', 'mine' => 'opt|any',
        ]]);
        $r->post('/expenses', fn (Request $req) => self::create($req), [
            'perm' => ['expenses.submit'],
            'body' => [
                'category' => 'req|enum:ExpenseCategory', 'amount' => 'req|num|min:0.01', 'incurredOn' => 'req|date',
                'description' => 'req|string|min:3|max:191', 'assetId' => 'opt|uuid', 'projectId' => 'opt|uuid',
                'reference' => 'opt|string|max:191', 'branchId' => 'opt|uuid', 'payee' => 'opt|string|max:191',
                'ledgerAccountId' => 'opt|uuid', 'receiptKey' => 'opt|string|max:191', 'paidFromId' => 'opt|uuid', 'campaignId' => 'opt|uuid',
            ],
        ]);
        $r->patch('/expenses/:id', fn (Request $req) => self::update($req), [
            'perm' => ['expenses.submit'],
            'body' => [
                'category' => 'opt|enum:ExpenseCategory', 'amount' => 'opt|num|min:0.01', 'incurredOn' => 'opt|date',
                'description' => 'opt|string|min:3|max:191', 'assetId' => 'opt|uuid', 'projectId' => 'opt|uuid',
                'reference' => 'opt|string|max:191', 'branchId' => 'opt|uuid', 'payee' => 'opt|string|max:191',
                'ledgerAccountId' => 'opt|uuid', 'receiptKey' => 'opt|string|max:191', 'paidFromId' => 'opt|uuid', 'campaignId' => 'opt|uuid',
            ],
        ]);
        $r->post('/expenses/:id/approve', fn (Request $req) => self::approve($req), ['perm' => ['expenses.approve']]);
        $r->post('/expenses/:id/reject', fn (Request $req) => self::reject($req), [
            'perm' => ['expenses.approve'], 'body' => ['reason' => 'req|string|min:3|max:191'],
        ]);
        $r->post('/expenses/:id/pay', fn (Request $req) => self::pay($req), [
            'perm' => ['expenses.pay'], 'body' => ['treasuryAccountId' => 'req|uuid', 'paidAt' => 'opt|date'],
        ]);
        $r->get('/reports/revenue-and-expenses', fn (Request $req) => self::revenueAndExpenses($req->query), [
            'perm' => ['reports.revenueAndExpenses'], 'query' => ['from' => 'opt|any', 'to' => 'opt|any'],
        ]);
    }
}
