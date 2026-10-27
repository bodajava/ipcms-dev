<?php
declare(strict_types=1);

namespace Ipcms\Modules;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Http\Request;
use Ipcms\Http\Router;
use Ipcms\Http\Validator;
use Ipcms\Orm\Orm;
use Ipcms\Orm\PrismaError;
use Ipcms\Services\Leave;
use Ipcms\Services\Ledger;
use Ipcms\Support\Dec;
use Ipcms\Support\HrDates;
use Ipcms\Support\Page;
use Ipcms\Support\PayrollCalc;
use Ipcms\Support\PdfJson;

/**
 * HR: employee files and departments, leave, monthly payroll and everyone's own
 * self-service view (port of backend/src/hr). Payslip/register PDFs are drawn by
 * the web app: with ?format=json the PDF routes return the payslip / the payroll
 * run (see PdfJson), without it they answer 501.
 */
final class HrModule
{
    private const PAY_FIELDS = ['basicSalary', 'paymentMethod', 'bankName', 'bankAccount', 'socialInsuranceNo'];
    private const USER_SUMMARY = ['select' => [
        'id' => true, 'fullName' => true, 'email' => true, 'isActive' => true,
        'role' => ['select' => ['name' => true]],
        'branch' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
    ]];
    private const DEPARTMENT_SUMMARY = ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]];
    private const MANAGER = ['select' => ['id' => true, 'fullName' => true]];
    private const RUN_SUMMARY = ['select' => ['id' => true, 'reference' => true, 'year' => true, 'month' => true, 'status' => true]];
    private const PAYSLIP_INCLUDE = ['lines' => ['orderBy' => ['order' => 'asc']]];

    private static function leave(): Leave
    {
        return App::service(Leave::class);
    }

    // --- helpers ----------------------------------------------------------------

    /**
     * Validator plus `@Matches` checks (the Validator DSL has no regex token).
     *
     * @param array<string,array{0:string,1:string,2:bool}> $patterns field => [regex, message, required]
     */
    private static function dto(array $input, array $rules, array $patterns = []): array
    {
        $errors = [];
        $out = [];
        try {
            $out = Validator::validate($input, $rules);
        } catch (HttpException $e) {
            $m = $e->body()['message'];
            $errors = is_array($m) ? $m : [$m];
        }
        foreach ($patterns as $field => [$regex, $message, $required]) {
            $v = $input[$field] ?? null;
            if ($v === null) {
                if ($required) $errors[] = $message;
                continue;
            }
            if (!is_string($v) || !preg_match($regex, $v)) {
                $errors[] = $message;
            } else {
                $out[$field] = $v;
            }
        }
        if ($errors) throw HttpException::badRequest($errors);
        return $out;
    }

    private static function regexMessage(string $field, string $regex): string
    {
        return "$field must match $regex regular expression";
    }

    private static function withoutPay(array $profile): array
    {
        foreach (self::PAY_FIELDS as $f) unset($profile[$f]);
        return $profile;
    }

    private static function maskAccount(?string $value): ?string
    {
        if (!$value) return null;
        return '••••' . mb_substr((string)preg_replace('/\s+/', '', $value), -4);
    }

    private static function date(?string $v): ?\DateTimeImmutable
    {
        return $v ? HrDates::dayOf($v) : null;
    }

    private static function assertUser(string $id): void
    {
        if (!App::orm()->user->findUnique(['where' => ['id' => $id], 'select' => ['id' => true]])) throw HttpException::notFound('User not found');
    }

    private static function findProfile(string $userId): array
    {
        return App::orm()->employeeProfile->findUnique(['where' => ['userId' => $userId]]) ?? throw HttpException::notFound('Employee file not found');
    }

    // --- self-service -------------------------------------------------------------

    private static function overview(array $actor): array
    {
        $orm = App::orm();
        $profile = $orm->employeeProfile->findUnique([
            'where' => ['userId' => $actor['sub']],
            'include' => ['department' => self::DEPARTMENT_SUMMARY, 'manager' => self::MANAGER],
        ]);
        if (!$profile) return ['profile' => null, 'balances' => [], 'requests' => []];
        $balances = self::leave()->balancesFor($actor['sub'], (int)Orm::now()->format('Y'));
        $requests = $orm->leaveRequest->findMany([
            'where' => ['userId' => $actor['sub']], 'orderBy' => ['startDate' => 'desc'], 'take' => 20,
            'include' => [
                'leaveType' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true]],
                'decidedBy' => self::MANAGER,
            ],
        ]);
        $profile['nationalId'] = self::maskAccount($profile['nationalId']);
        $profile['bankAccount'] = self::maskAccount($profile['bankAccount']);
        return ['profile' => $profile, 'balances' => $balances, 'requests' => $requests];
    }

    // --- departments --------------------------------------------------------------

    private static function departments(): array
    {
        return App::orm()->department->findMany([
            'orderBy' => [['isActive' => 'desc'], ['code' => 'asc']],
            'include' => ['manager' => self::MANAGER, '_count' => ['select' => ['employees' => true]]],
        ]);
    }

    private static function createDepartment(array $dto): array
    {
        $orm = App::orm();
        $code = strtoupper(trim($dto['code']));
        if ($orm->department->findUnique(['where' => ['code' => $code]])) throw HttpException::conflict("Department $code already exists");
        if (!empty($dto['managerId'])) self::assertUser($dto['managerId']);
        return $orm->department->create(['data' => ['code' => $code] + $dto]);
    }

    private static function updateDepartment(string $id, array $dto): array
    {
        $orm = App::orm();
        $department = $orm->department->findUnique(['where' => ['id' => $id]]);
        if (!$department) throw HttpException::notFound('Department not found');
        $code = isset($dto['code']) ? strtoupper(trim($dto['code'])) : null;
        if ($code && $code !== $department['code'] && $orm->department->findUnique(['where' => ['code' => $code]])) {
            throw HttpException::conflict("Department $code already exists");
        }
        if (!empty($dto['managerId'])) self::assertUser($dto['managerId']);
        if ($code) $dto['code'] = $code;
        return $orm->department->update(['where' => ['id' => $id], 'data' => $dto]);
    }

    // --- employees ------------------------------------------------------------------

    private static function listEmployees(Request $req): array
    {
        $orm = App::orm();
        $p = Page::from($req->query);
        $q = $req->query;
        $statuses = (require dirname(__DIR__) . '/Generated/schema.php')['enums']['EmploymentStatus'];
        $where = [];
        if (!empty($q['departmentId'])) $where['departmentId'] = $q['departmentId'];
        if (isset($q['status']) && in_array($q['status'], $statuses, true)) $where['status'] = $q['status'];
        if ($p->q !== null) {
            $where['OR'] = [
                ['employeeNo' => ['contains' => $p->q]], ['jobTitle' => ['contains' => $p->q]],
                ['user' => ['fullName' => ['contains' => $p->q]]], ['user' => ['email' => ['contains' => $p->q]]],
            ];
        }
        $items = $orm->employeeProfile->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize, 'orderBy' => ['employeeNo' => 'asc'],
            'include' => ['user' => self::USER_SUMMARY, 'department' => self::DEPARTMENT_SUMMARY, 'manager' => self::MANAGER],
        ]);
        $total = $orm->employeeProfile->count(['where' => $where]);
        $seePay = App::permissions()->has($req->user, 'payroll.manage');
        return $p->envelope($seePay ? $items : array_map([self::class, 'withoutPay'], $items), $total);
    }

    private static function unprofiled(): array
    {
        return App::orm()->user->findMany([
            'where' => ['employeeProfile' => null], 'orderBy' => ['fullName' => 'asc'],
            'select' => ['id' => true, 'fullName' => true, 'email' => true, 'isActive' => true, 'role' => ['select' => ['name' => true]]],
        ]);
    }

    /** The whole file: profile, credentials, balances, requests and, for payroll, components and payslips. */
    private static function file(string $userId, array $caller): array
    {
        $orm = App::orm();
        $profile = $orm->employeeProfile->findUnique([
            'where' => ['userId' => $userId],
            'include' => ['user' => self::USER_SUMMARY, 'department' => self::DEPARTMENT_SUMMARY, 'manager' => self::MANAGER],
        ]);
        if (!$profile) throw HttpException::notFound('Employee file not found');
        $seePay = App::permissions()->has($caller, 'payroll.manage');
        $year = (int)Orm::now()->format('Y');
        $now = Orm::now();
        $soon = $now->modify('+60 days');

        $credentials = $orm->staffCredential->findMany(['where' => ['userId' => $userId], 'orderBy' => ['issuedOn' => 'desc']]);
        $balances = self::leave()->balancesFor($userId, $year);
        $requests = $orm->leaveRequest->findMany(['where' => ['userId' => $userId], 'orderBy' => ['startDate' => 'desc'], 'take' => 10, 'include' => ['leaveType' => true]]);
        $components = $seePay ? $orm->payComponent->findMany(['where' => ['userId' => $userId], 'orderBy' => [['isActive' => 'desc'], ['createdAt' => 'asc']]]) : null;
        $payslips = $seePay ? $orm->payslip->findMany([
            'where' => ['userId' => $userId], 'orderBy' => [['run' => ['year' => 'desc']], ['run' => ['month' => 'desc']]], 'take' => 12,
            'include' => ['run' => self::RUN_SUMMARY],
        ]) : null;
        $hourly = $seePay ? $orm->user->findUnique(['where' => ['id' => $userId], 'select' => ['hourlyRate' => true]]) : null;

        return [
            'profile' => $seePay ? ($profile + ['hourlyRate' => $hourly['hourlyRate'] ?? null]) : self::withoutPay($profile),
            'credentials' => array_map(fn ($c) => $c + [
                'expired' => $c['expiresOn'] ? $c['expiresOn'] < $now : false,
                'expiringSoon' => $c['expiresOn'] ? ($c['expiresOn'] >= $now && $c['expiresOn'] <= $soon) : false,
            ], $credentials),
            'balances' => $balances,
            'requests' => $requests,
            'payComponents' => $components,
            'payslips' => $payslips,
        ];
    }

    /** @return array<string,mixed> only the keys the caller sent (Prisma ignores undefined) */
    private static function profileData(array $dto): array
    {
        $data = [];
        foreach (['departmentId', 'managerId', 'employmentType', 'status', 'nationalId', 'gender', 'phone', 'address', 'emergencyContactName', 'emergencyContactPhone', 'notes'] as $k) {
            if (array_key_exists($k, $dto)) $data[$k] = $dto[$k];
        }
        foreach (['birthDate', 'probationEndsOn'] as $k) {
            if (!empty($dto[$k])) $data[$k] = HrDates::dayOf($dto[$k]);
        }
        return $data;
    }

    private static function assertRefs(string $userId, array $dto): void
    {
        $orm = App::orm();
        if (!empty($dto['managerId'])) {
            if ($dto['managerId'] === $userId) throw HttpException::badRequest('Nobody can be their own manager');
            self::assertUser($dto['managerId']);
        }
        if (!empty($dto['departmentId']) && !$orm->department->findUnique(['where' => ['id' => $dto['departmentId']]])) {
            throw HttpException::notFound('Department not found');
        }
        if (!empty($dto['nationalId'])) {
            $holder = $orm->employeeProfile->findUnique(['where' => ['nationalId' => $dto['nationalId']], 'select' => ['userId' => true]]);
            if ($holder && $holder['userId'] !== $userId) throw HttpException::conflict('That national ID is already on another file');
        }
        if (!empty($dto['birthDate']) && !empty($dto['hireDate'])) {
            if (HrDates::isoDay(HrDates::dayOf($dto['birthDate'])) >= HrDates::isoDay(HrDates::dayOf($dto['hireDate']))) {
                throw HttpException::badRequest('The birth date must precede hiring');
            }
        }
    }

    private static function createProfile(array $dto): array
    {
        $orm = App::orm();
        self::assertUser($dto['userId']);
        if ($orm->employeeProfile->findUnique(['where' => ['userId' => $dto['userId']]])) throw HttpException::conflict('This person already has an employee file');
        if (($dto['status'] ?? null) === 'TERMINATED') throw HttpException::badRequest('A new file cannot start terminated');
        self::assertRefs($dto['userId'], $dto);
        $data = self::profileData($dto);
        $create = fn (string $employeeNo) => $orm->employeeProfile->create(['data' => $data + [
            'userId' => $dto['userId'], 'jobTitle' => $dto['jobTitle'], 'hireDate' => HrDates::dayOf($dto['hireDate']), 'employeeNo' => $employeeNo,
        ]]);
        if (!empty($dto['employeeNo'])) {
            if ($orm->employeeProfile->findUnique(['where' => ['employeeNo' => $dto['employeeNo']]])) {
                throw HttpException::conflict("Employee number {$dto['employeeNo']} is taken");
            }
            return $create($dto['employeeNo']);
        }
        return App::reference()->withReference('employeeProfile', $create);
    }

    private static function updateProfile(string $userId, array $dto): array
    {
        $orm = App::orm();
        $profile = self::findProfile($userId);
        self::assertRefs($userId, $dto);
        if (!empty($dto['employeeNo']) && $dto['employeeNo'] !== $profile['employeeNo']
            && $orm->employeeProfile->findUnique(['where' => ['employeeNo' => $dto['employeeNo']]])) {
            throw HttpException::conflict("Employee number {$dto['employeeNo']} is taken");
        }
        if (($dto['status'] ?? null) === 'TERMINATED') throw HttpException::badRequest('Use terminate to end employment');
        $data = self::profileData($dto);
        if (!empty($dto['jobTitle'])) $data['jobTitle'] = $dto['jobTitle'];
        if (!empty($dto['hireDate'])) $data['hireDate'] = HrDates::dayOf($dto['hireDate']);
        if (!empty($dto['employeeNo'])) $data['employeeNo'] = $dto['employeeNo'];
        return $orm->employeeProfile->update(['where' => ['userId' => $userId], 'data' => $data]);
    }

    private static function updateCompensation(string $userId, array $dto): array
    {
        $orm = App::orm();
        self::findProfile($userId);
        $basic = Dec::norm($dto['basicSalary']);
        $data = ['basicSalary' => $basic];
        foreach (['paymentMethod', 'bankName', 'bankAccount', 'socialInsuranceNo'] as $k) {
            if (array_key_exists($k, $dto)) $data[$k] = $dto[$k];
        }
        $profile = $orm->transaction(function (Orm $tx) use ($userId, $dto, $data) {
            $p = $tx->employeeProfile->update(['where' => ['userId' => $userId], 'data' => $data]);
            if (array_key_exists('hourlyRate', $dto) && $dto['hourlyRate'] !== null) {
                $tx->user->update(['where' => ['id' => $userId], 'data' => ['hourlyRate' => Dec::norm($dto['hourlyRate'])]]);
            }
            return $p;
        });
        // 26 working days of 8 hours: a starting point for job costing.
        return $profile + ['suggestedHourlyRate' => Dec::round(Dec::div($basic, 26 * 8), 2)];
    }

    /** Ends employment; pending and later approved leave is cancelled; the sign-in is disabled only on request. */
    private static function terminate(string $userId, array $dto, array $actor): array
    {
        $orm = App::orm();
        $profile = self::findProfile($userId);
        if ($profile['status'] === 'TERMINATED') throw HttpException::badRequest('This employment has already ended');
        $lastDay = HrDates::dayOf($dto['terminationDate']);
        if ($lastDay < $profile['hireDate']) throw HttpException::badRequest('The last day cannot be before hiring');
        if (!empty($dto['deactivateAccount']) && !App::permissions()->has($actor, 'users.manage')) {
            throw HttpException::forbidden('Only someone who manages accounts can disable the sign-in');
        }
        $updated = $orm->employeeProfile->update(['where' => ['userId' => $userId], 'data' => [
            'status' => 'TERMINATED', 'terminationDate' => $lastDay, 'terminationReason' => $dto['reason'],
        ]]);
        $future = $orm->leaveRequest->findMany([
            'where' => ['userId' => $userId, 'OR' => [['status' => 'PENDING'], ['status' => 'APPROVED', 'startDate' => ['gt' => $lastDay]]]],
            'select' => ['id' => true],
        ]);
        foreach ($future as $r) self::leave()->cancel($r['id'], $actor, 'Employment ended');
        if (!empty($dto['deactivateAccount'])) AuthModule::updateUser($actor['sub'], $userId, ['isActive' => false], $actor['role']);
        return $updated + ['cancelledLeave' => count($future)];
    }

    // --- pay components -----------------------------------------------------------

    private static function componentDates(?\DateTimeImmutable $startsOn, ?\DateTimeImmutable $endsOn): void
    {
        if ($startsOn && $endsOn && $endsOn < $startsOn) throw HttpException::badRequest('The end date is before the start date');
    }

    private static function addPayComponent(string $userId, array $dto): array
    {
        self::findProfile($userId);
        $startsOn = self::date($dto['startsOn'] ?? null);
        $endsOn = self::date($dto['endsOn'] ?? null);
        self::componentDates($startsOn, $endsOn);
        return App::orm()->payComponent->create(['data' => array_filter([
            'userId' => $userId, 'kind' => $dto['kind'], 'label' => $dto['label'], 'amount' => Dec::norm($dto['amount']),
            'startsOn' => $startsOn, 'endsOn' => $endsOn,
        ], fn ($v) => $v !== null)]);
    }

    private static function updatePayComponent(string $id, array $dto): array
    {
        $orm = App::orm();
        $component = $orm->payComponent->findUnique(['where' => ['id' => $id]]);
        if (!$component) throw HttpException::notFound('Pay component not found');
        self::componentDates(
            !empty($dto['startsOn']) ? HrDates::dayOf($dto['startsOn']) : ($component['startsOn'] ? HrDates::dayOf($component['startsOn']) : null),
            !empty($dto['endsOn']) ? HrDates::dayOf($dto['endsOn']) : ($component['endsOn'] ? HrDates::dayOf($component['endsOn']) : null),
        );
        $data = [];
        if (!empty($dto['kind'])) $data['kind'] = $dto['kind'];
        if (!empty($dto['label'])) $data['label'] = $dto['label'];
        if (isset($dto['amount'])) $data['amount'] = Dec::norm($dto['amount']);
        if (!empty($dto['startsOn'])) $data['startsOn'] = HrDates::dayOf($dto['startsOn']);
        if (!empty($dto['endsOn'])) $data['endsOn'] = HrDates::dayOf($dto['endsOn']);
        if (isset($dto['isActive'])) $data['isActive'] = $dto['isActive'];
        return $orm->payComponent->update(['where' => ['id' => $id], 'data' => $data]);
    }

    /** A component a payslip has already used is ended, not deleted. */
    private static function removePayComponent(string $id): array
    {
        $orm = App::orm();
        $component = $orm->payComponent->findUnique(['where' => ['id' => $id]]);
        if (!$component) throw HttpException::notFound('Pay component not found');
        $used = $orm->payslip->count(['where' => ['userId' => $component['userId'], 'run' => ['status' => ['not' => 'DRAFT']]]]);
        if ($used > 0) {
            $orm->payComponent->update(['where' => ['id' => $id], 'data' => ['isActive' => false]]);
            return ['success' => true, 'deactivated' => true];
        }
        $orm->payComponent->delete(['where' => ['id' => $id]]);
        return ['success' => true, 'deactivated' => false];
    }

    // --- payroll ----------------------------------------------------------------------

    private static function findRun(string $id): array
    {
        return App::orm()->payrollRun->findUnique(['where' => ['id' => $id]]) ?? throw HttpException::notFound('Payroll run not found');
    }

    private static function eligibleIn(\DateTimeImmutable $start, \DateTimeImmutable $end): array
    {
        return [
            'hireDate' => ['lte' => $end],
            'status' => ['not' => 'SUSPENDED'],
            'OR' => [
                ['status' => ['not' => 'TERMINATED'], 'terminationDate' => null],
                ['terminationDate' => ['gte' => $start]],
            ],
        ];
    }

    private static function listRuns(): array
    {
        return App::orm()->payrollRun->findMany([
            'orderBy' => [['year' => 'desc'], ['month' => 'desc']],
            'include' => ['createdBy' => self::MANAGER, 'approvedBy' => self::MANAGER],
        ]);
    }

    private static function createRun(array $dto, array $actor): array
    {
        $orm = App::orm();
        $reference = sprintf('PAY-%d-%02d', $dto['year'], $dto['month']);
        if ($orm->payrollRun->findUnique(['where' => ['year_month' => ['year' => $dto['year'], 'month' => $dto['month']]]])) {
            throw HttpException::conflict("Payroll $reference already exists");
        }
        try {
            $run = $orm->payrollRun->create(['data' => array_filter([
                'reference' => $reference, 'year' => $dto['year'], 'month' => $dto['month'], 'notes' => $dto['notes'] ?? null, 'createdById' => $actor['sub'],
            ], fn ($v) => $v !== null)]);
        } catch (PrismaError $e) {
            if ($e->prismaCode === 'P2002') throw HttpException::conflict("Payroll $reference already exists");
            throw $e;
        }
        self::calculate($run['id']);
        return self::getRun($run['id']);
    }

    /** (Re)builds a draft run's payslips from the current files; manual lines are kept. */
    private static function calculate(string $runId, ?string $onlyUserId = null): void
    {
        $orm = App::orm();
        $run = self::findRun($runId);
        if ($run['status'] !== 'DRAFT') throw HttpException::badRequest('Only a draft payroll can be recalculated');
        ['start' => $start, 'end' => $end] = HrDates::monthBounds($run['year'], $run['month']);
        $profiles = $orm->employeeProfile->findMany([
            'where' => ($onlyUserId ? ['userId' => $onlyUserId] : []) + self::eligibleIn($start, $end),
            'include' => ['user' => ['select' => ['fullName' => true]], 'department' => ['select' => ['nameEn' => true, 'nameAr' => true]]],
        ]);
        $userIds = array_column($profiles, 'userId');
        $components = $userIds ? $orm->payComponent->findMany(['where' => ['userId' => ['in' => $userIds], 'isActive' => true]]) : [];
        $existing = $orm->payslip->findMany(['where' => ['runId' => $runId] + ($onlyUserId ? ['userId' => $onlyUserId] : []), 'include' => ['lines' => true]]);
        $unpaid = self::leave()->unpaidDaysIn($userIds, $start, $end);
        $absences = $userIds ? $orm->attendance->groupBy([
            'by' => ['userId'],
            'where' => ['userId' => ['in' => $userIds], 'date' => ['gte' => $start, 'lte' => $end], 'status' => 'ABSENT', 'leaveRequestId' => null],
            '_count' => ['_all' => true],
        ]) : [];
        $policy = self::leave()->policy();
        $absentBy = [];
        foreach ($absences as $a) $absentBy[$a['userId']] = $a['_count']['_all'];
        $existingBy = [];
        foreach ($existing as $p) $existingBy[$p['userId']] = $p;
        $eligible = array_flip($userIds);

        $orm->transaction(function (Orm $tx) use ($profiles, $existing, $existingBy, $eligible, $components, $unpaid, $absentBy, $policy, $run, $runId) {
            $dropped = array_values(array_filter($existing, fn ($p) => !isset($eligible[$p['userId']])));
            if ($dropped) $tx->payslip->deleteMany(['where' => ['id' => ['in' => array_column($dropped, 'id')]]]);
            foreach ($profiles as $profile) {
                $previous = $existingBy[$profile['userId']] ?? null;
                $manual = array_values(array_filter($previous['lines'] ?? [], fn ($l) => $l['source'] === 'MANUAL'));
                $calc = PayrollCalc::calculate([
                    'year' => $run['year'], 'month' => $run['month'], 'profile' => $profile,
                    'components' => array_values(array_filter($components, fn ($c) => $c['userId'] === $profile['userId'])),
                    'unpaidDays' => $unpaid[$profile['userId']] ?? 0, 'absentDays' => $absentBy[$profile['userId']] ?? 0,
                    'dockAbsence' => $policy['dockAbsence'], 'manualLines' => $manual,
                ]);
                $data = [
                    'employeeNo' => $profile['employeeNo'], 'fullName' => $profile['user']['fullName'], 'jobTitle' => $profile['jobTitle'],
                    'departmentName' => $profile['department']['nameEn'] ?? null, 'basicSalary' => $profile['basicSalary'],
                    'paidDays' => $calc['paidDays'], 'unpaidDays' => $calc['unpaidDays'], 'grossPay' => $calc['grossPay'],
                    'totalDeductions' => $calc['totalDeductions'], 'netPay' => $calc['netPay'], 'paymentMethod' => $profile['paymentMethod'],
                ];
                $payslip = $previous
                    ? $tx->payslip->update(['where' => ['id' => $previous['id']], 'data' => $data])
                    : $tx->payslip->create(['data' => $data + ['runId' => $runId, 'userId' => $profile['userId']]]);
                $tx->payslipLine->deleteMany(['where' => ['payslipId' => $payslip['id']]]);
                if ($calc['lines']) {
                    $tx->payslipLine->createMany(['data' => array_map(fn ($l) => $l + ['payslipId' => $payslip['id']], $calc['lines'])]);
                }
            }
            $totals = PayrollCalc::totals($tx->payslip->findMany(['where' => ['runId' => $runId]]));
            $count = $tx->payslip->count(['where' => ['runId' => $runId]]);
            $tx->payrollRun->update(['where' => ['id' => $runId], 'data' => [
                'totalGross' => $totals['gross'], 'totalDeductions' => $totals['deductions'], 'totalNet' => $totals['net'], 'headcount' => $count,
            ]]);
        });
    }

    private static function getRun(string $id): array
    {
        $orm = App::orm();
        $run = $orm->payrollRun->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'createdBy' => self::MANAGER, 'approvedBy' => self::MANAGER,
                'expense' => ['select' => ['id' => true, 'amount' => true, 'paidAt' => true]],
                'payslips' => ['orderBy' => ['employeeNo' => 'asc'], 'include' => self::PAYSLIP_INCLUDE],
            ],
        ]);
        if (!$run) throw HttpException::notFound('Payroll run not found');
        ['start' => $start, 'end' => $end] = HrDates::monthBounds($run['year'], $run['month']);
        $suspended = $orm->employeeProfile->findMany([
            'where' => ['status' => 'SUSPENDED', 'hireDate' => ['lte' => $end], 'OR' => [['terminationDate' => null], ['terminationDate' => ['gte' => $start]]]],
            'select' => ['employeeNo' => true, 'user' => ['select' => ['fullName' => true]]],
        ]);
        $warnings = [];
        foreach ($run['payslips'] as $p) if (Dec::isZero($p['basicSalary'])) $warnings[] = ['code' => 'NO_SALARY', 'employeeNo' => $p['employeeNo'], 'fullName' => $p['fullName']];
        foreach ($run['payslips'] as $p) if (Dec::lt($p['netPay'], 0)) $warnings[] = ['code' => 'NEGATIVE_NET', 'employeeNo' => $p['employeeNo'], 'fullName' => $p['fullName']];
        foreach ($suspended as $p) $warnings[] = ['code' => 'SUSPENDED', 'employeeNo' => $p['employeeNo'], 'fullName' => $p['user']['fullName']];
        return $run + ['warnings' => $warnings];
    }

    private static function findDraftPayslip(string $runId, string $payslipId): array
    {
        $run = self::findRun($runId);
        if ($run['status'] !== 'DRAFT') throw HttpException::badRequest('Only a draft payroll can be changed');
        $payslip = App::orm()->payslip->findUnique(['where' => ['id' => $payslipId]]);
        if (!$payslip || $payslip['runId'] !== $runId) throw HttpException::notFound('Payslip not found');
        return $payslip;
    }

    private static function addLine(string $runId, string $payslipId, array $dto): array
    {
        $orm = App::orm();
        $payslip = self::findDraftPayslip($runId, $payslipId);
        $order = $orm->payslipLine->count(['where' => ['payslipId' => $payslipId]]);
        $orm->payslipLine->create(['data' => [
            'payslipId' => $payslipId, 'kind' => $dto['kind'], 'source' => 'MANUAL', 'label' => $dto['label'],
            'amount' => Dec::norm($dto['amount']), 'order' => $order,
        ]]);
        self::calculate($runId, $payslip['userId']);
        return self::getRun($runId);
    }

    private static function removeLine(string $runId, string $payslipId, string $lineId): array
    {
        $orm = App::orm();
        $payslip = self::findDraftPayslip($runId, $payslipId);
        $line = $orm->payslipLine->findUnique(['where' => ['id' => $lineId]]);
        if (!$line || $line['payslipId'] !== $payslipId) throw HttpException::notFound('Payslip line not found');
        if ($line['source'] !== 'MANUAL') throw HttpException::badRequest('Only a manual line can be removed; change the file and recalculate');
        $orm->payslipLine->delete(['where' => ['id' => $lineId]]);
        self::calculate($runId, $payslip['userId']);
        return self::getRun($runId);
    }

    private static function approveRun(string $id, array $actor): array
    {
        $orm = App::orm();
        $run = self::findRun($id);
        if ($run['status'] !== 'DRAFT') throw HttpException::badRequest('Only a draft payroll can be approved');
        $payslips = $orm->payslip->findMany(['where' => ['runId' => $id]]);
        if (!$payslips) throw HttpException::badRequest('There is nobody on this payroll');
        $negative = array_filter($payslips, fn ($p) => Dec::lt($p['netPay'], 0));
        if ($negative) throw HttpException::badRequest('Net pay is below zero for ' . implode(', ', array_column($negative, 'employeeNo')));
        $n = $orm->payrollRun->updateMany(['where' => ['id' => $id, 'status' => 'DRAFT'], 'data' => [
            'status' => 'APPROVED', 'approvedById' => $actor['sub'], 'approvedAt' => Orm::now(),
        ]]);
        if ($n['count'] === 0) throw HttpException::conflict('This payroll was just changed');
        return self::getRun($id);
    }

    private static function reopenRun(string $id): array
    {
        $orm = App::orm();
        $n = $orm->payrollRun->updateMany(['where' => ['id' => $id, 'status' => 'APPROVED'], 'data' => ['status' => 'DRAFT', 'approvedById' => null, 'approvedAt' => null]]);
        if ($n['count'] === 0) {
            self::findRun($id);
            throw HttpException::badRequest('Only an approved, unpaid payroll can be reopened');
        }
        return self::getRun($id);
    }

    /** Pays an approved month: status, expense and journal entry in one transaction. */
    private static function markPaid(string $id, array $dto, array $actor): array
    {
        $orm = App::orm();
        $run = self::findRun($id);
        if ($run['status'] !== 'APPROVED') throw HttpException::badRequest('Only an approved payroll can be paid');
        $paidOn = !empty($dto['paidOn']) ? HrDates::dayOf($dto['paidOn']) : HrDates::dayOf(Orm::now());
        if ($paidOn->getTimestamp() > time()) throw HttpException::badRequest('A payment cannot be dated in the future');
        $payslips = $orm->payslip->findMany(['where' => ['runId' => $id], 'include' => ['lines' => true]]);
        $totals = PayrollCalc::totals($payslips);
        if (!Dec::gt($totals['cost'], 0)) throw HttpException::badRequest('This payroll has nothing to pay');
        $end = HrDates::monthBounds($run['year'], $run['month'])['end'];
        /** @var Ledger $ledger */
        $ledger = App::service(Ledger::class);

        $orm->transaction(function (Orm $tx) use ($id, $dto, $actor, $run, $paidOn, $payslips, $totals, $end, $ledger) {
            $treasury = $ledger->treasuryLedger($tx, $dto['treasuryAccountId']);
            $n = $tx->payrollRun->updateMany(['where' => ['id' => $id, 'status' => 'APPROVED'], 'data' => ['status' => 'PAID', 'paidAt' => $paidOn]]);
            if ($n['count'] === 0) throw HttpException::conflict('This payroll was just paid');
            $expense = $tx->expense->create(['data' => [
                'category' => 'SALARIES', 'amount' => $totals['cost'], 'incurredOn' => $end, 'description' => "Payroll {$run['reference']}",
                'reference' => $run['reference'], 'payee' => count($payslips) . ' employees', 'status' => 'PAID', 'recordedById' => $actor['sub'],
                'approvedById' => $run['approvedById'] ?? $actor['sub'], 'approvedAt' => $run['approvedAt'] ?? Orm::now(),
                'paidFromId' => $treasury['id'], 'paidAt' => $paidOn, 'payrollRunId' => $id,
            ]]);
            $ledger->post($tx, [
                'date' => $paidOn, 'memo' => "Payroll {$run['reference']}", 'sourceType' => 'EXPENSE_PAYMENT', 'sourceId' => $expense['id'], 'postedById' => $actor['sub'],
                'lines' => [
                    ['systemKey' => 'EXPENSE_SALARIES', 'debit' => $totals['cost']],
                    ['accountId' => $treasury['ledgerAccountId'], 'credit' => $totals['net']],
                    ['systemKey' => 'PAYROLL_WITHHOLDINGS', 'credit' => $totals['withheld']],
                ],
            ]);
        });
        return self::getRun($id);
    }

    private static function removeRun(string $id): array
    {
        $orm = App::orm();
        $run = self::findRun($id);
        if ($run['status'] !== 'DRAFT') throw HttpException::badRequest('Only a draft payroll can be deleted');
        $n = $orm->payrollRun->deleteMany(['where' => ['id' => $id, 'status' => 'DRAFT']]);
        if ($n['count'] === 0) throw HttpException::conflict('This payroll was just changed');
        return ['success' => true];
    }

    private static function updateSettings(array $dto): array
    {
        $orm = App::orm();
        if (!$orm->companySettings->findUnique(['where' => ['id' => 'singleton']])) throw HttpException::badRequest('Finish the setup wizard first');
        $data = [];
        if (isset($dto['weeklyRestDays'])) {
            $days = array_values(array_unique($dto['weeklyRestDays']));
            sort($days);
            $data['weeklyRestDays'] = $days;
        }
        if (isset($dto['deductUnexcusedAbsence'])) $data['deductUnexcusedAbsence'] = $dto['deductUnexcusedAbsence'];
        $orm->companySettings->update(['where' => ['id' => 'singleton'], 'data' => $data]);
        return self::leave()->policy();
    }

    private static function myPayslips(string $userId): array
    {
        return App::orm()->payslip->findMany([
            'where' => ['userId' => $userId, 'run' => ['status' => ['not' => 'DRAFT']]],
            'orderBy' => [['run' => ['year' => 'desc']], ['run' => ['month' => 'desc']]],
            'include' => self::PAYSLIP_INCLUDE + ['run' => self::RUN_SUMMARY],
        ]);
    }

    /**
     * A payslip for the web app to draw as a PDF (payroll.ts payslipPdf): `$ownerId` restricts it to that
     * person's released months. The run is cut down to what the document prints, because the self-service
     * route must not hand an employee the whole month's payroll totals.
     */
    private static function payslipPdf(Request $req, ?string $ownerId): array
    {
        if (!PdfJson::wants($req)) throw PdfJson::unavailable();
        $payslip = App::orm()->payslip->findUnique([
            'where' => ['id' => $req->param('id')],
            'include' => self::PAYSLIP_INCLUDE + ['run' => self::RUN_SUMMARY],
        ]);
        if (!$payslip || ($ownerId !== null && ($payslip['userId'] !== $ownerId || $payslip['run']['status'] === 'DRAFT'))) {
            throw HttpException::notFound('Payslip not found');
        }
        return PdfJson::source('payslip', PdfJson::locale($req->query['locale'] ?? null), $payslip, [
            'filename' => "payslip-{$payslip['run']['reference']}-{$payslip['employeeNo']}",
        ]);
    }

    /** The payroll register: the run with every payslip and its lines (payroll.ts registerPdf). */
    private static function registerPdf(Request $req): array
    {
        if (!PdfJson::wants($req)) throw PdfJson::unavailable();
        $run = App::orm()->payrollRun->findUnique([
            'where' => ['id' => $req->param('id')],
            'include' => ['payslips' => ['orderBy' => ['employeeNo' => 'asc'], 'include' => self::PAYSLIP_INCLUDE]],
        ]);
        if (!$run) throw HttpException::notFound('Payroll run not found');
        return PdfJson::source('register', PdfJson::locale($req->query['locale'] ?? null), $run, [
            'filename' => "payroll-{$run['reference']}",
        ]);
    }

    // --- routes -----------------------------------------------------------------------

    public static function register(Router $r): void
    {
        $str = 'opt|string';
        $pdfQuery = ['locale' => $str, 'format' => 'opt|in:json'];
        $name = 'req|string|min:2|max:191';
        $codeRe = '/^[0-9A-Za-z_-]{2,20}$/';

        // MyHrController first: its static hr/me routes must not be shadowed by any hr/:param route.
        $r->get('/hr/me', fn (Request $req) => self::overview($req->user));
        $r->post('/hr/me/leave-requests', fn (Request $req) => self::leave()->create($req->user['sub'], self::dto($req->body, self::requestLeaveRules()), $req->user));
        $r->post('/hr/me/leave-requests/:id/cancel', fn (Request $req) => self::leave()->cancelOwn($req->param('id'), $req->user));
        $r->get('/hr/me/payslips', fn (Request $req) => self::myPayslips($req->user['sub']));
        $r->get('/hr/me/payslips/:id/pdf', fn (Request $req) => self::payslipPdf($req, $req->user['sub']), ['query' => $pdfQuery]);

        // EmployeesController
        $r->get('/hr/departments', fn () => self::departments(), ['perm' => ['hr.view']]);
        $r->post('/hr/departments', fn (Request $req) => self::createDepartment(self::dto($req->body,
            ['nameAr' => $name, 'managerId' => 'opt|uuid', 'nameEn' => $name],
            ['code' => [$codeRe, 'code is 2-20 letters, digits, dashes or underscores', true]]
        )), ['perm' => ['hr.manage']]);
        $r->patch('/hr/departments/:id', fn (Request $req) => self::updateDepartment($req->param('id'), self::dto($req->body,
            ['nameAr' => 'opt|string|min:2|max:191', 'nameEn' => 'opt|string|min:2|max:191', 'managerId' => 'opt|uuid', 'isActive' => 'opt|bool'],
            ['code' => [$codeRe, 'code is 2-20 letters, digits, dashes or underscores', false]]
        )), ['perm' => ['hr.manage']]);

        $r->get('/hr/employees', fn (Request $req) => self::listEmployees($req), [
            'perm' => ['hr.view'], 'query' => Page::RULES + ['departmentId' => $str, 'status' => $str],
        ]);
        $r->get('/hr/employees/unprofiled', fn () => self::unprofiled(), ['perm' => ['hr.manage']]);
        $r->get('/hr/employees/:userId', fn (Request $req) => self::file($req->param('userId'), $req->user), ['perm' => ['hr.view']]);

        $profileRules = [
            'departmentId' => 'opt|uuid', 'managerId' => 'opt|uuid', 'employmentType' => 'opt|enum:EmploymentType', 'status' => 'opt|enum:EmploymentStatus',
            'birthDate' => 'opt|date', 'gender' => 'opt|enum:Gender', 'phone' => 'opt|string|max:40', 'address' => 'opt|string|max:1000',
            'emergencyContactName' => 'opt|string|max:191', 'emergencyContactPhone' => 'opt|string|max:40', 'probationEndsOn' => 'opt|date',
            'notes' => 'opt|string|max:2000',
        ];
        $profilePatterns = static fn (bool $required) => [
            'nationalId' => ['/^\d{14}$/', 'nationalId must be 14 digits', false],
            'employeeNo' => ['/^[0-9A-Za-z_-]{1,30}$/', self::regexMessage('employeeNo', '/^[0-9A-Za-z_-]{1,30}$/'), false],
        ];
        $r->post('/hr/employees', fn (Request $req) => self::createProfile(self::dto($req->body,
            ['userId' => 'req|uuid', 'jobTitle' => $name, 'hireDate' => 'req|date'] + $profileRules, $profilePatterns(true)
        )), ['perm' => ['hr.manage']]);
        $r->patch('/hr/employees/:userId', fn (Request $req) => self::updateProfile($req->param('userId'), self::dto($req->body,
            ['userId' => 'opt|uuid', 'jobTitle' => 'opt|string|min:2|max:191', 'hireDate' => 'opt|date'] + $profileRules, $profilePatterns(false)
        )), ['perm' => ['hr.manage']]);
        $r->patch('/hr/employees/:userId/compensation', fn (Request $req) => self::updateCompensation($req->param('userId'), $req->body), [
            'perm' => ['payroll.manage'],
            'body' => [
                'basicSalary' => 'req|num|min:0', 'paymentMethod' => 'opt|enum:PaymentMethod', 'bankName' => 'opt|string|max:191',
                'bankAccount' => 'opt|string|max:64', 'socialInsuranceNo' => 'opt|string|max:32', 'hourlyRate' => 'opt|num|min:0',
            ],
        ]);
        $r->post('/hr/employees/:userId/terminate', fn (Request $req) => self::terminate($req->param('userId'), $req->body, $req->user), [
            'perm' => ['hr.manage'],
            'body' => ['terminationDate' => 'req|date', 'reason' => 'req|string|min:3|max:2000', 'deactivateAccount' => 'opt|bool'],
        ]);
        $r->get('/hr/employees/:userId/pay-components', function (Request $req) {
            self::findProfile($req->param('userId'));
            return App::orm()->payComponent->findMany(['where' => ['userId' => $req->param('userId')], 'orderBy' => [['isActive' => 'desc'], ['createdAt' => 'asc']]]);
        }, ['perm' => ['payroll.manage']]);
        $r->post('/hr/employees/:userId/pay-components', fn (Request $req) => self::addPayComponent($req->param('userId'), $req->body), [
            'perm' => ['payroll.manage'],
            'body' => ['kind' => 'req|enum:PayComponentKind', 'label' => $name, 'amount' => 'req|num|min:0.01', 'startsOn' => 'opt|date', 'endsOn' => 'opt|date'],
        ]);
        $r->patch('/hr/pay-components/:id', fn (Request $req) => self::updatePayComponent($req->param('id'), $req->body), [
            'perm' => ['payroll.manage'],
            'body' => [
                'kind' => 'opt|enum:PayComponentKind', 'label' => 'opt|string|min:2|max:191', 'amount' => 'opt|num|min:0.01',
                'startsOn' => 'opt|date', 'endsOn' => 'opt|date', 'isActive' => 'opt|bool',
            ],
        ]);
        $r->delete('/hr/pay-components/:id', fn (Request $req) => self::removePayComponent($req->param('id')), ['perm' => ['payroll.manage']]);

        // LeaveController
        $r->get('/hr/leave-types', fn (Request $req) => self::leave()->leaveTypes(($req->query['all'] ?? null) === 'true'), ['query' => ['all' => $str]]);
        $leaveTypeRules = [
            'nameAr' => $name, 'nameEn' => $name, 'annualDays' => 'req|num|min:0|max:366', 'maxCarryOverDays' => 'opt|num|min:0|max:366',
            'isPaid' => 'opt|bool', 'deductsBalance' => 'opt|bool', 'requiresDocument' => 'opt|bool', 'attendanceStatus' => 'opt|in:LEAVE,SICK',
        ];
        $leaveCode = ['code' => ['/^[0-9A-Z_]{2,20}$/', 'code is 2-20 capital letters, digits or underscores']];
        $r->post('/hr/leave-types', fn (Request $req) => self::leave()->createLeaveType(self::dto($req->body, $leaveTypeRules, ['code' => $leaveCode['code'] + [2 => true]])), ['perm' => ['hr.manage']]);
        $r->patch('/hr/leave-types/:id', fn (Request $req) => self::leave()->updateLeaveType($req->param('id'), self::dto($req->body, [
            'nameAr' => 'opt|string|min:2|max:191', 'nameEn' => 'opt|string|min:2|max:191', 'annualDays' => 'opt|num|min:0|max:366',
            'maxCarryOverDays' => 'opt|num|min:0|max:366', 'isPaid' => 'opt|bool', 'deductsBalance' => 'opt|bool', 'requiresDocument' => 'opt|bool',
            'attendanceStatus' => 'opt|in:LEAVE,SICK', 'isActive' => 'opt|bool',
        ], ['code' => $leaveCode['code'] + [2 => false]])), ['perm' => ['hr.manage']]);
        $r->get('/hr/holidays', function (Request $req) {
            $y = $req->query['year'] ?? null;
            return self::leave()->holidays(($y !== null && $y !== '' && is_numeric($y) && floor((float)$y) == (float)$y) ? (int)$y : null);
        }, ['query' => ['year' => $str]]);
        $r->post('/hr/holidays', fn (Request $req) => self::leave()->createHoliday($req->body), [
            'perm' => ['hr.manage'], 'body' => ['date' => 'req|date', 'nameAr' => $name, 'nameEn' => $name],
        ]);
        $r->delete('/hr/holidays/:id', fn (Request $req) => self::leave()->removeHoliday($req->param('id')), ['perm' => ['hr.manage']]);
        $r->get('/hr/leave-balances', function (Request $req) {
            $y = $req->query['year'] ?? null;
            $year = ($y !== null && is_numeric($y) && floor((float)$y) == (float)$y && (int)$y > 2000) ? (int)$y : (int)Orm::now()->format('Y');
            return self::leave()->balances($year, !empty($req->query['userId']) ? $req->query['userId'] : null);
        }, ['perm' => ['hr.view'], 'query' => ['year' => $str, 'userId' => $str]]);
        $r->post('/hr/leave-balances/generate', fn (Request $req) => self::leave()->generateBalances($req->body['year']), [
            'perm' => ['hr.manage'], 'body' => ['year' => 'req|int|min:2000|max:2100'],
        ]);
        $r->patch('/hr/leave-balances/:id', fn (Request $req) => self::leave()->adjustBalance($req->param('id'), $req->body), [
            'perm' => ['hr.manage'], 'body' => ['adjustmentDays' => 'req|num|min:-366|max:366', 'adjustmentNote' => 'req|string|min:3|max:1000'],
        ]);
        $r->get('/hr/leave-requests', fn (Request $req) => self::leave()->list(Page::from($req->query), $req->query), [
            'perm' => ['hr.view'], 'query' => Page::RULES + ['status' => $str, 'userId' => $str, 'from' => $str, 'to' => $str],
        ]);
        $r->get('/hr/leave-requests/inbox', fn (Request $req) => self::leave()->inbox($req->user));
        $r->post('/hr/leave-requests', function (Request $req) {
            $dto = $req->body;
            $userId = $dto['userId'] ?? null;
            unset($dto['userId']);
            return self::leave()->create($userId, $dto, $req->user);
        }, ['perm' => ['hr.manage'], 'body' => ['userId' => 'req|uuid'] + self::requestLeaveRules()]);
        $r->post('/hr/leave-requests/:id/approve', fn (Request $req) => self::leave()->approve($req->param('id'), $req->body, $req->user), [
            'body' => ['note' => 'opt|string|max:1000'],
        ]);
        $r->post('/hr/leave-requests/:id/reject', fn (Request $req) => self::leave()->reject($req->param('id'), $req->body, $req->user), [
            'body' => ['note' => 'req|string|min:3|max:1000'],
        ]);
        $r->post('/hr/leave-requests/:id/cancel', fn (Request $req) => self::leave()->cancel($req->param('id'), $req->user, $req->body['note'] ?? null), [
            'perm' => ['hr.manage'], 'body' => ['note' => 'opt|string|max:1000'],
        ]);

        // PayrollController
        $r->get('/hr/settings', fn () => self::leave()->policy(), ['perm' => ['hr.view']]);
        $r->patch('/hr/settings', fn (Request $req) => self::updateSettings($req->body), [
            'perm' => ['hr.manage'],
            'body' => ['weeklyRestDays' => ['opt|arr|max:6', 'of' => 'int|min:0|max:6'], 'deductUnexcusedAbsence' => 'opt|bool'],
        ]);
        $r->get('/hr/payroll-runs', fn () => self::listRuns(), ['perm' => ['payroll.manage']]);
        $r->post('/hr/payroll-runs', fn (Request $req) => self::createRun($req->body, $req->user), [
            'perm' => ['payroll.manage'], 'body' => ['year' => 'req|int|min:2000|max:2100', 'month' => 'req|int|min:1|max:12', 'notes' => 'opt|string|max:1000'],
        ]);
        $r->get('/hr/payroll-runs/:id/pdf', fn (Request $req) => self::registerPdf($req), ['perm' => ['payroll.manage'], 'query' => $pdfQuery]);
        $r->get('/hr/payroll-runs/:id', fn (Request $req) => self::getRun($req->param('id')), ['perm' => ['payroll.manage']]);
        $r->post('/hr/payroll-runs/:id/recalculate', function (Request $req) {
            self::calculate($req->param('id'));
            return self::getRun($req->param('id'));
        }, ['perm' => ['payroll.manage']]);
        $r->post('/hr/payroll-runs/:id/payslips/:payslipId/lines', fn (Request $req) => self::addLine($req->param('id'), $req->param('payslipId'), $req->body), [
            'perm' => ['payroll.manage'], 'body' => ['kind' => 'req|enum:PayslipLineKind', 'label' => $name, 'amount' => 'req|num|min:0.01'],
        ]);
        $r->delete('/hr/payroll-runs/:id/payslips/:payslipId/lines/:lineId', fn (Request $req) => self::removeLine($req->param('id'), $req->param('payslipId'), $req->param('lineId')), ['perm' => ['payroll.manage']]);
        $r->post('/hr/payroll-runs/:id/approve', fn (Request $req) => self::approveRun($req->param('id'), $req->user), ['perm' => ['payroll.approve']]);
        $r->post('/hr/payroll-runs/:id/reopen', fn (Request $req) => self::reopenRun($req->param('id')), ['perm' => ['payroll.approve']]);
        $r->post('/hr/payroll-runs/:id/mark-paid', fn (Request $req) => self::markPaid($req->param('id'), $req->body, $req->user), [
            'perm' => ['payroll.pay'], 'body' => ['treasuryAccountId' => 'req|uuid', 'paidOn' => 'opt|date'],
        ]);
        $r->delete('/hr/payroll-runs/:id', fn (Request $req) => self::removeRun($req->param('id')), ['perm' => ['payroll.manage']]);
        $r->get('/hr/payslips/:id/pdf', fn (Request $req) => self::payslipPdf($req, null), ['perm' => ['payroll.manage'], 'query' => $pdfQuery]);
    }

    private static function requestLeaveRules(): array
    {
        return ['leaveTypeId' => 'req|uuid', 'startDate' => 'req|date', 'endDate' => 'req|date', 'halfDay' => 'opt|bool', 'reason' => 'opt|string|max:1000'];
    }
}
