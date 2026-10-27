<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\Request;
use Ipcms\Http\Router;

/** Global search across the records the caller may open. Port of backend/src/search/search.module.ts. */
final class SearchModule
{
    private const GROUP_PERMISSION = [
        'customers' => ['customers.read'],
        'sites' => ['sites.read'],
        'workOrders' => ['workOrders.list', 'workOrders.execute'],
        'complaints' => ['complaints.read'],
        'invoices' => ['invoices.read'],
        'products' => ['inventory.read'],
        'leads' => ['leads.read'],
    ];
    private const PER_GROUP = 5;

    /** Joins the truthy parts with " · ", like filter(Boolean).join(' · '). */
    private static function join(array $parts): string
    {
        return implode(' · ', array_values(array_filter($parts, fn ($p) => $p !== null && $p !== '' && $p !== false)));
    }

    private static function search(string $term, array $granted): array
    {
        $orm = App::orm();
        $like = ['contains' => $term];
        $may = function (string $group) use ($granted): bool {
            foreach (self::GROUP_PERMISSION[$group] as $k) if (isset($granted[$k])) return true;
            return false;
        };
        $take = self::PER_GROUP;

        $customers = $may('customers') ? $orm->customer->findMany([
            'where' => ['OR' => [['name' => $like], ['code' => $like]]], 'take' => $take,
            'select' => ['id' => true, 'name' => true, 'code' => true],
        ]) : [];
        $sites = $may('sites') ? $orm->site->findMany([
            'where' => ['OR' => [['name' => $like], ['city' => $like]]], 'take' => $take,
            'select' => ['id' => true, 'name' => true, 'city' => true, 'customer' => ['select' => ['name' => true]]],
        ]) : [];
        $workOrders = $may('workOrders') ? $orm->workOrder->findMany([
            'where' => ['reference' => $like], 'take' => $take,
            'select' => ['id' => true, 'reference' => true, 'visit' => ['select' => ['site' => ['select' => ['name' => true]]]]],
        ]) : [];
        $complaints = $may('complaints') ? $orm->complaint->findMany([
            'where' => ['OR' => [['reference' => $like], ['subject' => $like]]], 'take' => $take,
            'select' => ['id' => true, 'reference' => true, 'subject' => true],
        ]) : [];
        $invoices = $may('invoices') ? $orm->invoice->findMany([
            'where' => ['reference' => $like], 'take' => $take,
            'select' => ['id' => true, 'reference' => true, 'customer' => ['select' => ['name' => true]]],
        ]) : [];
        $products = $may('products') ? $orm->product->findMany([
            'where' => ['OR' => [['nameEn' => $like], ['nameAr' => $like], ['code' => $like]]], 'take' => $take,
            'select' => ['id' => true, 'code' => true, 'nameEn' => true],
        ]) : [];
        $leads = $may('leads') ? $orm->lead->findMany([
            'where' => ['OR' => [['reference' => $like], ['contactName' => $like], ['companyName' => $like], ['phone' => $like]]], 'take' => $take,
            'select' => ['id' => true, 'reference' => true, 'contactName' => true, 'companyName' => true],
        ]) : [];

        $hits = [];
        foreach ($customers as $c) $hits[] = ['group' => 'customers', 'id' => $c['id'], 'label' => $c['name'], 'detail' => $c['code']];
        foreach ($sites as $s) {
            $hits[] = ['group' => 'sites', 'id' => $s['id'], 'label' => $s['name'], 'detail' => self::join([$s['customer']['name'] ?? null, $s['city']]) ?: null];
        }
        foreach ($workOrders as $w) $hits[] = ['group' => 'workOrders', 'id' => $w['id'], 'label' => $w['reference'], 'detail' => $w['visit']['site']['name'] ?? null];
        foreach ($complaints as $c) $hits[] = ['group' => 'complaints', 'id' => $c['id'], 'label' => $c['reference'], 'detail' => $c['subject']];
        foreach ($invoices as $i) $hits[] = ['group' => 'invoices', 'id' => $i['id'], 'label' => $i['reference'], 'detail' => $i['customer']['name'] ?? null];
        foreach ($products as $p) $hits[] = ['group' => 'products', 'id' => $p['id'], 'label' => $p['nameEn'], 'detail' => $p['code']];
        foreach ($leads as $l) {
            $hits[] = ['group' => 'leads', 'id' => $l['id'], 'label' => $l['contactName'], 'detail' => self::join([$l['reference'], $l['companyName']])];
        }
        return $hits;
    }

    public static function register(Router $r): void
    {
        $r->get('/search', function (Request $req) {
            $term = trim((string)($req->query['q'] ?? ''));
            // Under two characters nearly everything matches, which is not a search.
            if (mb_strlen($term) < 2) return [];
            return self::search($term, App::permissions()->forUser($req->user));
        }, ['perm' => ['search.use'], 'query' => ['q' => 'opt|string']]);
    }
}
