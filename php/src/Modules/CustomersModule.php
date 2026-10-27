<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Orm\Orm;
use Ipcms\Support\Page;

final class CustomersModule
{
    private const CONTACT = [
        'name' => 'req|string|min:2', 'role' => 'opt|string', 'phone' => 'req|string|min:6',
        'email' => 'opt|email', 'isPrimary' => 'opt|bool',
    ];

    private static function findOne(string $id): array
    {
        $customer = App::orm()->customer->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'contacts' => true,
                'sites' => true,
                'contracts' => ['orderBy' => ['createdAt' => 'desc'], 'take' => 10],
                'inspections' => ['include' => ['site' => ['select' => ['id' => true, 'name' => true]]], 'orderBy' => ['scheduledAt' => 'desc'], 'take' => 10],
                'invoices' => ['orderBy' => ['issueDate' => 'desc'], 'take' => 10],
                'complaints' => ['orderBy' => ['createdAt' => 'desc'], 'take' => 10],
            ],
        ]);
        return $customer ?? throw HttpException::notFound('Customer not found');
    }

    private static function contactOf(string $customerId, string $contactId): array
    {
        $contact = App::orm()->customerContact->findUnique(['where' => ['id' => $contactId]]);
        if (!$contact || $contact['customerId'] !== $customerId) throw HttpException::notFound('Customer contact not found');
        return $contact;
    }

    public static function register(Router $r): void
    {
        $r->get('/customers', function (Request $req) {
            $p = Page::from($req->query);
            $where = $p->q ? ['OR' => [['name' => ['contains' => $p->q]], ['code' => ['contains' => $p->q]]]] : [];
            $orm = App::orm();
            $items = $orm->customer->findMany([
                'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['createdAt' => 'desc'],
                'include' => ['contacts' => ['where' => ['isPrimary' => true], 'take' => 1], '_count' => ['select' => ['sites' => true, 'contracts' => true]]],
            ]);
            return $p->envelope($items, $orm->customer->count(['where' => $where]));
        }, ['perm' => ['customers.read'], 'query' => Page::RULES]);

        $r->get('/customers/:id', fn (Request $req) => self::findOne($req->param('id')), ['perm' => ['customers.read']]);

        $r->post('/customers', function (Request $req) {
            $contacts = $req->body['contacts'] ?? [];
            $data = $req->body;
            unset($data['contacts']);
            return App::reference()->withReference('customer', fn (string $code) => App::orm()->customer->create([
                'data' => $data + ['code' => $code] + ($contacts ? ['contacts' => ['create' => $contacts]] : []),
                'include' => ['contacts' => true],
            ]));
        }, ['perm' => ['customers.write'], 'body' => [
            'name' => 'req|string|min:2', 'type' => 'req|enum:CustomerType', 'taxNumber' => 'opt|string', 'notes' => 'opt|string',
            'contacts' => ['opt|arr', 'of' => self::CONTACT],
        ]]);

        $r->patch('/customers/:id', function (Request $req) {
            self::findOne($req->param('id'));
            return App::orm()->customer->update(['where' => ['id' => $req->param('id')], 'data' => $req->body]);
        }, ['perm' => ['customers.write'], 'body' => [
            'name' => 'opt|string|min:2', 'type' => 'opt|enum:CustomerType', 'taxNumber' => 'opt|string', 'notes' => 'opt|string', 'isActive' => 'opt|bool',
        ]]);

        // Customers are deactivated, never deleted: their service history is the record.
        $r->delete('/customers/:id', function (Request $req) {
            self::findOne($req->param('id'));
            return App::orm()->customer->update(['where' => ['id' => $req->param('id')], 'data' => ['isActive' => false]]);
        }, ['perm' => ['customers.delete']]);

        $r->post('/customers/:customerId/contacts', function (Request $req) {
            $customerId = $req->param('customerId');
            self::findOne($customerId);
            $dto = $req->body;
            return App::orm()->transaction(function (Orm $tx) use ($customerId, $dto) {
                if (!empty($dto['isPrimary'])) $tx->customerContact->updateMany(['where' => ['customerId' => $customerId], 'data' => ['isPrimary' => false]]);
                return $tx->customerContact->create(['data' => $dto + ['customerId' => $customerId]]);
            });
        }, ['perm' => ['customers.write'], 'body' => self::CONTACT]);

        $r->patch('/customers/:customerId/contacts/:contactId', function (Request $req) {
            $customerId = $req->param('customerId');
            $contactId = $req->param('contactId');
            self::contactOf($customerId, $contactId);
            $dto = $req->body;
            return App::orm()->transaction(function (Orm $tx) use ($customerId, $contactId, $dto) {
                if (!empty($dto['isPrimary'])) {
                    $tx->customerContact->updateMany(['where' => ['customerId' => $customerId, 'id' => ['not' => $contactId]], 'data' => ['isPrimary' => false]]);
                }
                return $tx->customerContact->update(['where' => ['id' => $contactId], 'data' => $dto]);
            });
        }, ['perm' => ['customers.write'], 'body' => array_map(fn ($s) => str_replace('req|', 'opt|', $s), self::CONTACT)]);

        $r->delete('/customers/:customerId/contacts/:contactId', function (Request $req) {
            self::contactOf($req->param('customerId'), $req->param('contactId'));
            return App::orm()->customerContact->delete(['where' => ['id' => $req->param('contactId')]]);
        }, ['perm' => ['customers.write']]);
    }
}
