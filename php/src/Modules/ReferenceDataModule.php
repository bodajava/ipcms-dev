<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\Router;
use Ipcms\Services\CompanyProfile;

/** Lookup lists every form needs, open to any signed-in user. */
final class ReferenceDataModule
{
    public static function register(Router $r): void
    {
        $orm = fn () => App::orm();

        // The letterhead a printed document carries (the same profile the PDFs use).
        $r->get('/reference-data/company', fn () => (App::service(CompanyProfile::class))->get());

        $r->get('/reference-data/pest-types', fn () => $orm()->pestType->findMany(['orderBy' => ['nameEn' => 'asc']]));

        $r->get('/reference-data/service-types', fn () => $orm()->serviceType->findMany(['where' => ['isActive' => true], 'orderBy' => ['nameEn' => 'asc']]));

        $r->get('/reference-data/teams', fn () => $orm()->team->findMany([
            'where' => ['isActive' => true],
            'include' => ['members' => ['include' => ['user' => ['select' => ['id' => true, 'fullName' => true]]]]],
        ]));

        $r->get('/reference-data/technicians', fn () => $orm()->user->findMany([
            'where' => ['isActive' => true, 'role' => ['name' => ['in' => ['TECHNICIAN', 'SUPERVISOR']]]],
            'select' => ['id' => true, 'fullName' => true, 'email' => true, 'role' => ['select' => ['name' => true]]],
            'orderBy' => ['fullName' => 'asc'],
        ]));

        // People who work leads: whoever holds leads.write after exceptions.
        $r->get('/reference-data/marketers', function () use ($orm) {
            $users = $orm()->user->findMany([
                'where' => ['isActive' => true],
                'select' => ['id' => true, 'fullName' => true, 'role' => ['select' => ['name' => true]]],
                'orderBy' => ['fullName' => 'asc'],
            ]);
            return array_values(array_filter($users, fn ($u) => App::permissions()->has(['sub' => $u['id'], 'role' => $u['role']['name']], 'leads.write')));
        });

        // Anyone who can own a non-conformance or a corrective action. No email: open to everyone.
        $r->get('/reference-data/quality-owners', fn () => $orm()->user->findMany([
            'where' => ['isActive' => true],
            'select' => ['id' => true, 'fullName' => true, 'role' => ['select' => ['name' => true]]],
            'orderBy' => ['fullName' => 'asc'],
        ]));

        $r->get('/reference-data/complaint-assignees', fn () => $orm()->user->findMany([
            'where' => ['isActive' => true, 'role' => ['name' => ['in' => ['SENIOR_MANAGEMENT', 'OPERATIONS_MANAGER', 'SUPERVISOR', 'QUALITY_OFFICER']]]],
            'select' => ['id' => true, 'fullName' => true, 'email' => true, 'role' => ['select' => ['name' => true]]],
            'orderBy' => ['fullName' => 'asc'],
        ]));
    }
}
