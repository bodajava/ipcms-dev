<?php
declare(strict_types=1);

/**
 * The GET endpoints the parity check compares. Grows with each ported module.
 * `$get('/path')` reads from the Node API so detail routes can use real ids.
 */
return function (callable $get): array {
    $paths = [
        '/health',
        '/setup/status',
        '/auth/me',
        '/auth/users',
        '/permissions/catalogue',
        '/permissions/roles',
        '/notifications',
        '/notifications?unread=true',
        '/notifications/unread-count',
        '/notifications/preferences',
        '/reference-data/company',
        '/reference-data/pest-types',
        '/reference-data/service-types',
        '/reference-data/teams',
        '/reference-data/technicians',
        '/reference-data/marketers',
        '/reference-data/quality-owners',
        '/reference-data/complaint-assignees',
        '/branches',
        '/customers',
        '/customers?q=a&pageSize=2&page=1',
        '/sites',
        '/sites?q=a&pageSize=2',
        '/projects',
        '/projects?status=ACTIVE',
        '/assets',
        '/assets?kind=VEHICLE',
        '/assets/due-for-service',
        '/assets/due-for-service?withinDays=365',
        '/teams',
        '/inspections',
        '/inspections?status=COMPLETED',
        '/contracts',
        '/contracts?status=ACTIVE',
        '/contracts?expiringInDays=400',
        '/visits',
        '/visits?status=SCHEDULED',
        '/visits?from=2026-01-01&to=2027-01-01&pageSize=5',
        '/complaints',
        '/complaints?status=OPEN',
        '/quotes',
        '/quotes/stats',
        '/quotes?status=SENT',
        '/quotes?sort=total&dir=asc&pageSize=3',
        '/quotes?q=a&expiringInDays=365',
    ];
    foreach (($get('/quotes?pageSize=100')['items'] ?? []) as $q) {
        $paths[] = '/quotes/' . $q['id'];
        $paths[] = '/signatures?subject=QUOTE&subjectId=' . $q['id'];
    }

    foreach (($get('/branches') ?? []) as $b) $paths[] = '/branches/' . $b['id'];
    foreach (($get('/customers?pageSize=100')['items'] ?? []) as $c) {
        $paths[] = '/customers/' . $c['id'];
        $paths[] = '/sites?customerId=' . $c['id'];
    }
    foreach (($get('/auth/users') ?? []) as $u) $paths[] = '/permissions/users/' . $u['id'];
    foreach (($get('/sites?pageSize=100')['items'] ?? []) as $s) $paths[] = '/sites/' . $s['id'];
    foreach (($get('/projects?pageSize=100')['items'] ?? []) as $p) $paths[] = '/projects/' . $p['id'];
    foreach (($get('/assets?pageSize=100')['items'] ?? []) as $a) $paths[] = '/assets/' . $a['id'];
    foreach (($get('/teams') ?? []) as $t) $paths[] = '/teams/' . $t['id'];
    foreach (($get('/inspections?pageSize=100')['items'] ?? []) as $i) {
        $paths[] = '/inspections/' . $i['id'];
        $paths[] = '/signatures?subject=INSPECTION&subjectId=' . $i['id'];
    }
    foreach (($get('/contracts?pageSize=100')['items'] ?? []) as $c) {
        $paths[] = '/contracts/' . $c['id'];
        $paths[] = '/signatures?subject=CONTRACT&subjectId=' . $c['id'];
    }
    foreach (($get('/visits?pageSize=100')['items'] ?? []) as $v) $paths[] = '/visits/' . $v['id'];
    foreach (($get('/complaints?pageSize=100')['items'] ?? []) as $c) $paths[] = '/complaints/' . $c['id'];

    // Stock alerts, inventory, procurement, work orders.
    array_push(
        $paths,
        '/stock-alerts', '/stock-alerts?status=OPEN', '/stock-alerts?kind=LOW_STOCK&pageSize=5', '/stock-alerts/summary', '/stock-alerts/settings',
        '/inventory/products', '/inventory/products?q=a&pageSize=3', '/inventory/warehouses', '/inventory/batches', '/inventory/movements',
        '/inventory/movements?pageSize=5&page=2', '/inventory/custody', '/inventory/alerts', '/inventory/alerts?expiryWindowDays=400',
        '/procurement/suppliers', '/procurement/orders', '/procurement/orders?status=APPROVED', '/procurement/requisitions',
        '/procurement/requisitions?mine=true', '/work-orders', '/work-orders?status=AWAITING_REVIEW',
    );
    foreach (($get('/inventory/products?pageSize=100')['items'] ?? []) as $p) $paths[] = '/inventory/products/' . $p['id'] . '/levels';
    foreach (($get('/inventory/batches') ?? []) as $b) {
        $paths[] = '/inventory/batches?productId=' . $b['productId'];
        $paths[] = '/inventory/movements?batchId=' . $b['id'];
    }
    foreach (($get('/procurement/orders?pageSize=100')['items'] ?? []) as $o) $paths[] = '/procurement/orders/' . $o['id'];
    foreach (($get('/procurement/requisitions?pageSize=100')['items'] ?? []) as $q) $paths[] = '/procurement/requisitions/' . $q['id'];
    foreach (($get('/work-orders?pageSize=100')['items'] ?? []) as $w) $paths[] = '/work-orders/' . $w['id'];

    // marketing, leads, calendar, dashboard, search
    array_push(
        $paths,
        '/marketing/campaigns', '/marketing/campaigns?status=ACTIVE', '/marketing/campaigns?q=a&pageSize=2&page=1',
        '/marketing/campaigns?channel=FACEBOOK', '/marketing/activities', '/marketing/activities?from=2026-01-01&to=2026-12-31&pageSize=5',
        '/marketing/kpis', '/marketing/kpis?from=2026-01-01&to=2026-12-31', '/marketing/team-performance', '/marketing/team-performance?month=2026-09',
        '/marketing/team-performance?month=2026-10', '/leads', '/leads?status=NEW', '/leads?due=overdue', '/leads?due=today', '/leads?mine=true',
        '/leads?q=a&pageSize=3', '/leads/pipeline', '/leads/pipeline?mine=true', '/leads/duplicates?phone=0100123456789',
        '/calendar?from=2026-09-01T00:00:00.000Z&to=2026-10-31T00:00:00.000Z', '/calendar?from=2026-07-01&to=2026-08-15&includeCancelled=true',
        '/calendar?from=2026-09-01&to=2026-10-15&sources=VISIT,EVENT', '/calendar?from=2026-10-01&to=2026-11-15&sources=LEAVE,CREDENTIAL_EXPIRY,CONTRACT_RENEWAL',
        '/calendar?from=2026-10-01&to=2026-12-31',
        '/dashboard/summary', '/dashboard/recent-visits', '/dashboard/recent-visits?limit=3', '/dashboard/revenue', '/dashboard/revenue?days=365',
        '/dashboard/technician-performance', '/dashboard/technician-performance?days=365',
        '/search?q=a', '/search?q=co', '/search?q=ipc', '/search?q=x', '/search?q=2026',
    );
    foreach (($get('/marketing/campaigns?pageSize=100')['items'] ?? []) as $c) {
        $paths[] = '/marketing/campaigns/' . $c['id'];
        $paths[] = '/marketing/campaigns/' . $c['id'] . '/performance';
        $paths[] = '/leads?campaignId=' . $c['id'];
        $paths[] = '/marketing/kpis?campaignId=' . $c['id'];
        $paths[] = '/marketing/activities?campaignId=' . $c['id'];
    }
    foreach (($get('/leads?pageSize=100')['items'] ?? []) as $l) $paths[] = '/leads/' . $l['id'];

    // quality, quality-assurance, monitoring-devices
    array_push(
        $paths,
        '/quality/checklist-templates', '/quality/checklist-templates?purpose=QA_AUDIT', '/quality/checklist-templates?purpose=SERVICE',
        '/quality/incidents', '/quality/incidents?status=OPEN', '/quality/incidents?pageSize=1&page=2',
        '/quality/audits', '/quality/audits?status=COMPLETED', '/quality/audits?kind=SITE', '/quality/audits?mine=true', '/quality/audits?q=QA&pageSize=2',
        '/quality/audit-candidates', '/quality/audit-candidates?days=90&limit=5',
        '/quality/non-conformances', '/quality/non-conformances?open=true', '/quality/non-conformances?overdue=true',
        '/quality/non-conformances?severity=HIGH', '/quality/non-conformances?q=Bait',
        '/quality/actions', '/quality/actions?open=true', '/quality/actions?overdue=true', '/quality/actions?mine=true', '/quality/actions?status=DONE',
        '/quality/kpis', '/quality/kpis?from=2026-01-01&to=2026-12-31', '/quality/kpis?days=1',
    );
    foreach (($get('/quality/audits?pageSize=100')['items'] ?? []) as $a) $paths[] = '/quality/audits/' . $a['id'];
    foreach (($get('/quality/non-conformances?pageSize=100')['items'] ?? []) as $n) $paths[] = '/quality/non-conformances/' . $n['id'];
    foreach (($get('/sites?pageSize=100')['items'] ?? []) as $s) {
        $paths[] = '/sites/' . $s['id'] . '/devices';
        $paths[] = '/sites/' . $s['id'] . '/devices?active=all';
        $paths[] = '/sites/' . $s['id'] . '/devices?type=RODENT_BAIT_STATION&q=0';
        $paths[] = '/reports/device-activity/' . $s['id'];
        $paths[] = '/reports/device-activity/' . $s['id'] . '?from=2026-01-01&to=2026-12-31';
        foreach (array_slice($get('/sites/' . $s['id'] . '/devices?active=all') ?? [], 0, 3) as $d) {
            $paths[] = '/sites/' . $s['id'] . '/devices/' . $d['id'] . '/readings';
            $paths[] = '/sites/' . $s['id'] . '/devices/' . $d['id'] . '/readings?take=2';
        }
    }
    foreach (($get('/visits?pageSize=100')['items'] ?? []) as $v) {
        $w = $get('/visits/' . $v['id'])['workOrder'] ?? null;
        if ($w) $paths[] = '/work-orders/' . $w['id'] . '/device-readings';
    }
    foreach (($get('/quality/audits?pageSize=100')['items'] ?? []) as $a) {
        if (!empty($a['workOrderId'])) $paths[] = '/quality/work-orders/' . $a['workOrderId'] . '/checklist';
    }

    // staff, HR, planning and costing
    array_push(
        $paths,
        '/staff', '/staff/expiring-credentials', '/staff/expiring-credentials?withinDays=365', '/staff/attendance', '/staff/attendance?date=2026-10-01',
        '/hr/me', '/hr/me/payslips', '/hr/departments', '/hr/employees', '/hr/employees?q=a&pageSize=2&page=1', '/hr/employees?status=ACTIVE',
        '/hr/employees/unprofiled', '/hr/leave-types', '/hr/leave-types?all=true', '/hr/holidays', '/hr/holidays?year=2026', '/hr/leave-balances',
        '/hr/leave-balances?year=2026', '/hr/leave-requests', '/hr/leave-requests?status=PENDING', '/hr/leave-requests?status=APPROVED&pageSize=5',
        '/hr/leave-requests?from=2026-01-01&to=2026-12-31', '/hr/leave-requests/inbox', '/hr/settings', '/hr/payroll-runs', '/reports/retreatments',
    );
    foreach (($get('/hr/employees?pageSize=100')['items'] ?? []) as $e) {
        $paths[] = '/hr/employees/' . $e['userId'];
        $paths[] = '/hr/employees/' . $e['userId'] . '/pay-components';
        $paths[] = '/hr/leave-balances?userId=' . $e['userId'];
        $paths[] = '/hr/leave-requests?userId=' . $e['userId'];
    }
    foreach (($get('/hr/payroll-runs') ?? []) as $run) $paths[] = '/hr/payroll-runs/' . $run['id'];
    foreach (($get('/inspections?pageSize=100')['items'] ?? []) as $i) $paths[] = '/inspections/' . $i['id'] . '/plan';
    foreach (($get('/work-orders?pageSize=100')['items'] ?? []) as $w) $paths[] = '/reports/job-cost/' . $w['id'];
    foreach (($get('/customers?pageSize=100')['items'] ?? []) as $c) $paths[] = '/reports/customer-profitability/' . $c['id'];
    foreach (($get('/contracts?pageSize=100')['items'] ?? []) as $c) $paths[] = '/reports/contract-profitability/' . $c['id'];
    foreach (($get('/projects?pageSize=100')['items'] ?? []) as $p) $paths[] = '/reports/project-profitability/' . $p['id'];
    // operational reports (reports.module.ts)
    array_push(
        $paths,
        '/reports/material-consumption', '/reports/material-consumption?from=2026-01-01&to=2026-12-31', '/reports/material-consumption?from=garbage',
        '/reports/complaints', '/reports/complaints?from=2026-01-01&to=2026-12-31',
        '/reports/activity', '/reports/activity?from=2026-01-01&to=2026-12-31', '/reports/stock-position',
    );
    foreach (array_slice($get('/sites?pageSize=100')['items'] ?? [], 0, 15) as $s) $paths[] = '/reports/site-history/' . $s['id'];
    foreach (array_slice($get('/inspections?pageSize=100')['items'] ?? [], 0, 15) as $i) $paths[] = '/reports/inspection/' . $i['id'];
    foreach (array_slice($get('/work-orders?pageSize=100')['items'] ?? [], 0, 20) as $w) $paths[] = '/reports/service/' . $w['id'];
    foreach (array_slice($get('/customers?pageSize=100')['items'] ?? [], 0, 15) as $c) $paths[] = '/reports/customer-history/' . $c['id'];
    foreach (array_slice($get('/contracts?pageSize=100')['items'] ?? [], 0, 15) as $c) {
        $paths[] = '/reports/contract/' . $c['id'];
        $paths[] = '/reports/contract-visits/' . $c['id'];
    }

    // finance, invoices, expenses
    array_push(
        $paths,
        '/invoices', '/invoices?status=PAID', '/invoices?status=ISSUED', '/invoices?status=DRAFT', '/invoices?overdue=true', '/invoices?pageSize=2&page=2',
        '/expenses', '/expenses?status=PENDING_APPROVAL', '/expenses?status=PAID', '/expenses?mine=true', '/expenses?category=FUEL', '/expenses?q=a&pageSize=3',
        '/reports/revenue-and-expenses', '/reports/revenue-and-expenses?from=2026-01-01&to=2026-12-31',
        '/finance/overview', '/finance/settings', '/finance/accounts', '/finance/accounts?asOf=2026-06-30',
        '/finance/treasury', '/finance/treasury/options', '/finance/journals', '/finance/journals?sourceType=INVOICE', '/finance/journals?q=Invoice&pageSize=3',
        '/finance/journals?from=2026-01-01&to=2026-12-31', '/finance/journals?sourceType=MANUAL',
        '/finance/receivables/aging', '/finance/receivables/aging?asOf=2026-06-30', '/finance/payables/aging', '/finance/payables/aging?asOf=2026-06-30',
        '/finance/payables/bills', '/finance/payables/bills?status=POSTED', '/finance/payables/payments', '/finance/payables/open-bills',
        '/finance/statements/profit-and-loss', '/finance/statements/profit-and-loss?from=2026-01-01&to=2026-12-31',
        '/finance/statements/balance-sheet', '/finance/statements/balance-sheet?asOf=2026-06-30',
        '/finance/statements/trial-balance', '/finance/statements/trial-balance?from=2026-01-01&to=2026-12-31',
        '/finance/statements/cash-flow', '/finance/statements/cash-flow?from=2026-01-01&to=2026-12-31',
    );
    foreach (($get('/invoices?pageSize=100')['items'] ?? []) as $i) $paths[] = '/invoices/' . $i['id'];
    foreach (($get('/finance/accounts') ?? []) as $a) {
        if (($a['_count']['lines'] ?? 0) > 0) {
            $paths[] = '/finance/accounts/' . $a['id'] . '/ledger';
            $paths[] = '/finance/accounts/' . $a['id'] . '/ledger?from=2026-01-01&to=2026-12-31';
        }
    }
    foreach (($get('/finance/treasury') ?? []) as $t) {
        $paths[] = '/finance/treasury/' . $t['id'] . '/statement';
        $paths[] = '/finance/treasury/' . $t['id'] . '/statement?from=2026-01-01&to=2026-12-31';
    }
    foreach (($get('/finance/journals?pageSize=40')['items'] ?? []) as $j) $paths[] = '/finance/journals/' . $j['id'];
    foreach (($get('/customers?pageSize=100')['items'] ?? []) as $c) {
        $paths[] = '/finance/receivables/customers/' . $c['id'] . '/statement';
        $paths[] = '/finance/receivables/customers/' . $c['id'] . '/statement?from=2026-01-01&to=2026-12-31';
    }
    foreach (($get('/finance/payables/bills?pageSize=100')['items'] ?? []) as $b) {
        $paths[] = '/finance/payables/bills/' . $b['id'];
        $paths[] = '/finance/payables/open-bills?supplierId=' . $b['supplierId'];
        $paths[] = '/finance/payables/payments?supplierId=' . $b['supplierId'];
        if (!empty($b['purchaseOrderId'])) $paths[] = '/finance/payables/billable?purchaseOrderId=' . $b['purchaseOrderId'];
    }

    return $paths;
};
