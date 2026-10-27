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
use Ipcms\Support\PdfJson;

/** Invoices (§16): draft, issue (journals to the ledger), part/full payment, cancel, reverse a payment. */
final class InvoicesModule
{
    private static function ledger(): Ledger
    {
        return App::service(Ledger::class);
    }

    /** Status follows the balance and the due date, never the caller. */
    public static function deriveStatus(string $total, string $paid, \DateTimeInterface $dueDate, ?\DateTimeInterface $now = null): string
    {
        if (Dec::gte($paid, $total)) return 'PAID';
        if (Dec::gt($paid, 0)) return 'PARTIALLY_PAID';
        return $dueDate < ($now ?? Orm::now()) ? 'OVERDUE' : 'ISSUED';
    }

    private static function findAll(Request $req): array
    {
        $q = $req->query;
        $p = Page::from($q);
        $where = [];
        if (!empty($q['status'])) $where['status'] = $q['status'];
        // OVERDUE is in the list: it is the status markOverdue() sets, and the report must still show it.
        if (($q['overdue'] ?? null) === 'true') {
            $where['dueDate'] = ['lt' => Orm::now()];
            $where['status'] = ['in' => ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE']];
        }
        $orm = App::orm();
        $items = $orm->invoice->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['issueDate' => 'desc'],
            'include' => [
                'customer' => ['select' => ['id' => true, 'name' => true]],
                'contract' => ['select' => ['id' => true, 'reference' => true]],
            ],
        ]);
        return $p->envelope($items, $orm->invoice->count(['where' => $where]));
    }

    private static function findOne(string $id): array
    {
        $invoice = App::orm()->invoice->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'customer' => true, 'contract' => true, 'lines' => true,
                'payments' => [
                    'include' => [
                        'recordedBy' => ['select' => ['fullName' => true]],
                        'treasuryAccount' => ['select' => ['id' => true, 'code' => true, 'name' => true]],
                    ],
                    'orderBy' => ['paidAt' => 'asc'],
                ],
            ],
        ]);
        return $invoice ?? throw HttpException::notFound('Invoice not found');
    }

    private static function create(array $dto): array
    {
        if (!$dto['lines']) throw HttpException::badRequest('An invoice needs at least one line');
        $taxRate = Dec::norm($dto['taxRate'] ?? 0);
        $lines = [];
        $subtotal = '0';
        foreach ($dto['lines'] as $l) {
            $quantity = Dec::norm($l['quantity'] ?? 1);
            $unitPrice = Dec::norm($l['unitPrice']);
            $lineTotal = Dec::mul($quantity, $unitPrice);
            $subtotal = Dec::add($subtotal, $lineTotal);
            $row = ['description' => $l['description'], 'quantity' => $quantity, 'unitPrice' => $unitPrice, 'lineTotal' => $lineTotal];
            if (!empty($l['visitId'])) $row['visitId'] = $l['visitId'];
            $lines[] = $row;
        }
        $taxTotal = Dec::div(Dec::mul($subtotal, $taxRate), 100);
        return App::reference()->withReference('invoice', fn (string $reference) => App::orm()->invoice->create([
            'data' => [
                'reference' => $reference, 'customerId' => $dto['customerId'], 'contractId' => $dto['contractId'] ?? null,
                'projectId' => $dto['projectId'] ?? null, 'dueDate' => $dto['dueDate'], 'taxRate' => $taxRate,
                'subtotal' => $subtotal, 'taxTotal' => $taxTotal, 'total' => Dec::add($subtotal, $taxTotal),
                'lines' => ['create' => $lines],
            ],
            'include' => ['lines' => true, 'customer' => true],
        ]));
    }

    /** Dr receivable (total), Cr service revenue (subtotal), Cr VAT output (total - subtotal). */
    public static function postInvoice(Orm $tx, array $invoice, ?string $postedById = null): array
    {
        $dims = ['customerId' => $invoice['customerId'], 'projectId' => $invoice['projectId']];
        return self::ledger()->post($tx, [
            'date' => $invoice['issueDate'], 'memo' => "Invoice {$invoice['reference']}", 'sourceType' => 'INVOICE',
            'sourceId' => $invoice['id'], 'postedById' => $postedById,
            'lines' => [
                ['systemKey' => 'AR', 'debit' => $invoice['total']] + $dims,
                ['systemKey' => 'REVENUE_SERVICES', 'credit' => $invoice['subtotal']] + $dims,
                ['systemKey' => 'VAT_OUTPUT', 'credit' => Dec::sub($invoice['total'], $invoice['subtotal'])] + $dims,
            ],
        ]);
    }

    /** Dr the cash box or bank, Cr the customer's receivable. */
    public static function postPayment(Orm $tx, array $payment, array $invoice, ?string $postedById = null): array
    {
        $treasury = self::ledger()->treasuryLedger($tx, $payment['treasuryAccountId']);
        return self::ledger()->post($tx, [
            'date' => $payment['paidAt'], 'memo' => "Payment on {$invoice['reference']}", 'sourceType' => 'CUSTOMER_PAYMENT',
            'sourceId' => $payment['id'], 'postedById' => $postedById,
            'lines' => [
                ['accountId' => $treasury['ledgerAccountId'], 'debit' => $payment['amount']],
                ['systemKey' => 'AR', 'credit' => $payment['amount'], 'customerId' => $invoice['customerId'], 'projectId' => $invoice['projectId']],
            ],
        ]);
    }

    private static function issue(string $id): ?array
    {
        $invoice = self::findOne($id);
        if ($invoice['status'] !== 'DRAFT') throw HttpException::badRequest("Only a draft invoice can be issued (this one is {$invoice['status']})");
        return App::orm()->transaction(function (Orm $tx) use ($id, $invoice) {
            // Conditional, so a double click cannot issue (and journal) it twice.
            $now = Orm::now();
            $n = $tx->invoice->updateMany(['where' => ['id' => $id, 'status' => 'DRAFT'], 'data' => ['status' => 'ISSUED', 'issueDate' => $now]]);
            if ($n['count'] === 0) throw HttpException::conflict('Invoice already issued');
            self::postInvoice($tx, ['issueDate' => $now] + $invoice);
            return $tx->invoice->findUnique(['where' => ['id' => $id]]);
        });
    }

    private static function recordPayment(string $id, array $dto, array $user): ?array
    {
        $invoice = self::findOne($id);
        if ($invoice['status'] === 'CANCELLED') throw HttpException::badRequest('This invoice was cancelled');
        if ($invoice['status'] === 'DRAFT') throw HttpException::badRequest('Issue the invoice before recording payment against it');
        $amount = Dec::norm($dto['amount']);
        $outstanding = Dec::sub($invoice['total'], $invoice['amountPaid']);
        if (Dec::gt($amount, $outstanding)) throw HttpException::badRequest("That is more than the $outstanding still outstanding on this invoice");
        $paidAt = !empty($dto['paidAt']) ? Accounting::parse($dto['paidAt']) : Orm::now();
        if ($paidAt === null || $paidAt > Orm::now()) throw HttpException::badRequest('A payment cannot be dated in the future');

        return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user, $invoice, $amount, $paidAt) {
            $treasury = self::ledger()->treasuryLedger($tx, $dto['treasuryAccountId'] ?? null);
            $amountPaid = Dec::add($invoice['amountPaid'], $amount);
            // Only applies if nobody else recorded a payment since we read the invoice.
            $n = $tx->invoice->updateMany([
                'where' => ['id' => $id, 'amountPaid' => $invoice['amountPaid']],
                'data' => ['amountPaid' => $amountPaid, 'status' => Dec::gte($amountPaid, $invoice['total']) ? 'PAID' : 'PARTIALLY_PAID'],
            ]);
            if ($n['count'] === 0) throw HttpException::conflict('Another payment was just recorded on this invoice; reload and try again');
            $data = ['invoiceId' => $id, 'amount' => $amount, 'method' => $dto['method'], 'paidAt' => $paidAt, 'treasuryAccountId' => $treasury['id'], 'recordedById' => $user['sub']];
            foreach (['reference', 'notes'] as $k) if (array_key_exists($k, $dto)) $data[$k] = $dto[$k];
            $payment = $tx->payment->create(['data' => $data]);
            self::postPayment($tx, $payment, $invoice, $user['sub']);
            return $tx->invoice->findUnique(['where' => ['id' => $id], 'include' => ['payments' => true]]);
        });
    }

    /** Cancels an invoice nobody has paid anything against, and takes it off the books. */
    private static function cancel(string $id, array $dto, array $user): ?array
    {
        $invoice = self::findOne($id);
        if ($invoice['status'] === 'CANCELLED') throw HttpException::badRequest('This invoice is already cancelled');
        if (!Dec::isZero($invoice['amountPaid'])) throw HttpException::badRequest('Reverse the payments on this invoice before cancelling it');
        return App::orm()->transaction(function (Orm $tx) use ($id, $dto, $user) {
            $n = $tx->invoice->updateMany([
                'where' => ['id' => $id, 'amountPaid' => 0, 'status' => ['not' => 'CANCELLED']],
                'data' => ['status' => 'CANCELLED', 'cancelledAt' => Orm::now(), 'cancelReason' => $dto['reason']],
            ]);
            if ($n['count'] === 0) throw HttpException::conflict('The invoice changed; reload and try again');
            self::ledger()->reverseSource($tx, 'INVOICE', $id, ['reason' => $dto['reason'], 'postedById' => $user['sub']]);
            return $tx->invoice->findUnique(['where' => ['id' => $id]]);
        });
    }

    /** A bounced cheque, or money entered against the wrong invoice. */
    private static function reversePayment(string $id, string $paymentId, array $dto, array $user): ?array
    {
        $invoice = self::findOne($id);
        $payment = null;
        foreach ($invoice['payments'] as $p) if ($p['id'] === $paymentId) $payment = $p;
        if (!$payment) throw HttpException::notFound('Payment not found');
        if ($payment['reversedAt']) throw HttpException::badRequest('This payment was already reversed');
        return App::orm()->transaction(function (Orm $tx) use ($id, $paymentId, $dto, $user, $invoice, $payment) {
            $marked = $tx->payment->updateMany([
                'where' => ['id' => $paymentId, 'reversedAt' => null],
                'data' => ['reversedAt' => Orm::now(), 'reversalReason' => $dto['reason']],
            ]);
            if ($marked['count'] === 0) throw HttpException::conflict('This payment was already reversed');
            $amountPaid = Dec::sub($invoice['amountPaid'], $payment['amount']);
            $n = $tx->invoice->updateMany([
                'where' => ['id' => $id, 'amountPaid' => $invoice['amountPaid']],
                'data' => ['amountPaid' => $amountPaid, 'status' => self::deriveStatus($invoice['total'], $amountPaid, $invoice['dueDate'])],
            ]);
            if ($n['count'] === 0) throw HttpException::conflict('The invoice changed; reload and try again');
            self::ledger()->reverseSource($tx, 'CUSTOMER_PAYMENT', $paymentId, ['reason' => $dto['reason'], 'postedById' => $user['sub']]);
            return $tx->invoice->findUnique(['where' => ['id' => $id], 'include' => ['payments' => true]]);
        });
    }

    /** Overdue is a derived fact; this recomputes it for every issued invoice past its due date. */
    private static function markOverdue(): array
    {
        $n = App::orm()->invoice->updateMany([
            'where' => ['dueDate' => ['lt' => Orm::now()], 'status' => ['in' => ['ISSUED', 'PARTIALLY_PAID']]],
            'data' => ['status' => 'OVERDUE'],
        ]);
        return ['markedOverdue' => $n['count']];
    }

    public static function register(Router $r): void
    {
        $reason = ['reason' => 'req|string|min:3|max:191'];

        $r->get('/invoices', fn (Request $req) => self::findAll($req), [
            'perm' => ['invoices.read'], 'query' => Page::RULES + ['status' => 'opt|any', 'overdue' => 'opt|any'],
        ]);
        $r->get('/invoices/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['invoices.read']]);
        // No PDF engine on this host: with ?format=json the route returns the invoice, the letterhead and who is
        // printing (what the Node service feeds its renderer), and the web app draws the document.
        $r->get('/invoices/:id/pdf', function (Request $req) {
            if (!PdfJson::wants($req)) throw PdfJson::unavailable();
            return PdfJson::source('invoice', PdfJson::locale($req->query['locale'] ?? null), self::findOne($req->param('id')), [
                'generatedBy' => PdfJson::generatedBy($req),
            ]);
        }, ['perm' => ['invoices.read'], 'rate' => [30, 60], 'query' => ['locale' => 'opt|in:ar,en', 'format' => 'opt|in:json']]);

        $r->post('/invoices', fn (Request $req) => self::create($req->body), [
            'perm' => ['invoices.write'],
            'body' => [
                'customerId' => 'req|uuid', 'dueDate' => 'req|date', 'contractId' => 'opt|uuid', 'projectId' => 'opt|uuid',
                'taxRate' => 'opt|num|min:0',
                'lines' => ['req|arr', 'of' => [
                    'description' => 'req|string', 'unitPrice' => 'req|num|min:0', 'visitId' => 'opt|uuid', 'quantity' => 'opt|num|min:0',
                ]],
            ],
        ]);
        $r->patch('/invoices/:id/issue', fn (Request $req) => self::issue($req->param('id')), ['perm' => ['invoices.write']]);
        $r->post('/invoices/:id/payments', fn (Request $req) => self::recordPayment($req->param('id'), $req->body, $req->user), [
            'perm' => ['invoices.recordPayment'],
            'body' => [
                'amount' => 'req|num|min:0.01', 'method' => 'req|enum:PaymentMethod', 'reference' => 'opt|string', 'notes' => 'opt|string',
                'paidAt' => 'opt|date', 'treasuryAccountId' => 'opt|uuid',
            ],
        ]);
        $r->post('/invoices/:id/cancel', fn (Request $req) => self::cancel($req->param('id'), $req->body, $req->user), [
            'perm' => ['invoices.cancel'], 'body' => $reason,
        ]);
        $r->post('/invoices/:id/payments/:paymentId/reverse', fn (Request $req) => self::reversePayment($req->param('id'), $req->param('paymentId'), $req->body, $req->user), [
            'perm' => ['invoices.cancel'], 'body' => $reason,
        ]);
        $r->post('/invoices/mark-overdue', fn () => self::markOverdue(), ['perm' => ['invoices.write']]);
    }
}
