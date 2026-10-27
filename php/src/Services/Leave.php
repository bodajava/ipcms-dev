<?php
declare(strict_types=1);

namespace Ipcms\Services;

use Ipcms\App;
use Ipcms\Http\HttpException;
use Ipcms\Orm\Orm;
use Ipcms\Orm\PrismaError;
use Ipcms\Support\Dec;
use Ipcms\Support\HrDates;
use Ipcms\Support\Page;

/**
 * Leave (hr/leave.ts): types, public holidays, yearly balances and the
 * request -> decision workflow. Day counts are always the server's: working
 * days between two dates, skipping weekly rest days and public holidays.
 */
final class Leave
{
    private const DEFAULT_TYPES = [
        ['code' => 'ANNUAL', 'nameAr' => 'إجازة اعتيادية', 'nameEn' => 'Annual leave', 'annualDays' => 21, 'maxCarryOverDays' => 7, 'isPaid' => true, 'deductsBalance' => true, 'requiresDocument' => false, 'attendanceStatus' => 'LEAVE'],
        ['code' => 'CASUAL', 'nameAr' => 'إجازة عارضة', 'nameEn' => 'Casual leave', 'annualDays' => 6, 'maxCarryOverDays' => 0, 'isPaid' => true, 'deductsBalance' => true, 'requiresDocument' => false, 'attendanceStatus' => 'LEAVE'],
        ['code' => 'SICK', 'nameAr' => 'إجازة مرضية', 'nameEn' => 'Sick leave', 'annualDays' => 0, 'maxCarryOverDays' => 0, 'isPaid' => true, 'deductsBalance' => false, 'requiresDocument' => true, 'attendanceStatus' => 'SICK'],
        ['code' => 'UNPAID', 'nameAr' => 'إجازة بدون أجر', 'nameEn' => 'Unpaid leave', 'annualDays' => 0, 'maxCarryOverDays' => 0, 'isPaid' => false, 'deductsBalance' => false, 'requiresDocument' => false, 'attendanceStatus' => 'LEAVE'],
    ];

    public const REQUEST_INCLUDE = [
        'leaveType' => ['select' => ['id' => true, 'code' => true, 'nameAr' => true, 'nameEn' => true, 'isPaid' => true]],
        'user' => ['select' => ['id' => true, 'fullName' => true]],
        'requestedBy' => ['select' => ['id' => true, 'fullName' => true]],
        'decidedBy' => ['select' => ['id' => true, 'fullName' => true]],
    ];

    public function __construct(private readonly Orm $orm)
    {
    }

    /** Creates whichever default leave type is missing (the Node API did this at boot, bin/cron.php does it here); never updates one. Returns how many it created. */
    public function ensureLeaveTypes(): int
    {
        $have = array_column($this->orm->leaveType->findMany(['select' => ['code' => true]]), 'code');
        $created = 0;
        foreach (self::DEFAULT_TYPES as $type) {
            if (in_array($type['code'], $have, true)) continue;
            $this->orm->leaveType->create(['data' => $type]);
            $created++;
        }
        return $created;
    }

    // --- policy ------------------------------------------------------------

    /** @return array{restDays:list<int>,dockAbsence:bool} */
    public function policy(): array
    {
        $s = $this->orm->companySettings->findUnique(['where' => ['id' => 'singleton'], 'select' => ['weeklyRestDays' => true, 'deductUnexcusedAbsence' => true]]);
        return ['restDays' => HrDates::restDaysFrom($s['weeklyRestDays'] ?? null), 'dockAbsence' => $s['deductUnexcusedAbsence'] ?? false];
    }

    /** @return list<\DateTimeImmutable> */
    public function workingDaysBetween(\DateTimeInterface $start, \DateTimeInterface $end): array
    {
        $policy = $this->policy();
        $holidays = $this->orm->publicHoliday->findMany(['where' => ['date' => ['gte' => $start, 'lte' => $end]], 'select' => ['date' => true]]);
        return HrDates::workingDays($start, $end, $policy['restDays'], array_column($holidays, 'date'));
    }

    // --- leave types and holidays -----------------------------------------

    public function leaveTypes(bool $includeInactive): array
    {
        $this->ensureLeaveTypes();
        return $this->orm->leaveType->findMany([
            'where' => $includeInactive ? [] : ['isActive' => true],
            'orderBy' => [['isActive' => 'desc'], ['code' => 'asc']],
        ]);
    }

    public function createLeaveType(array $dto): array
    {
        if ($this->orm->leaveType->findUnique(['where' => ['code' => $dto['code']]])) {
            throw HttpException::conflict("Leave type {$dto['code']} already exists");
        }
        return $this->orm->leaveType->create(['data' => $dto]);
    }

    public function updateLeaveType(string $id, array $dto): array
    {
        $type = $this->orm->leaveType->findUnique(['where' => ['id' => $id]]);
        if (!$type) throw HttpException::notFound('Leave type not found');
        if (!empty($dto['code']) && $dto['code'] !== $type['code']) throw HttpException::badRequest('A leave type code cannot be changed');
        return $this->orm->leaveType->update(['where' => ['id' => $id], 'data' => $dto]);
    }

    public function holidays(?int $year): array
    {
        $y = $year ?? (int)Orm::now()->format('Y');
        return $this->orm->publicHoliday->findMany([
            'where' => ['date' => ['gte' => new \DateTimeImmutable("$y-01-01", Orm::utc()), 'lte' => new \DateTimeImmutable("$y-12-31", Orm::utc())]],
            'orderBy' => ['date' => 'asc'],
        ]);
    }

    public function createHoliday(array $dto): array
    {
        $date = HrDates::dayOf($dto['date']);
        if ($this->orm->publicHoliday->findUnique(['where' => ['date' => $date]])) {
            throw HttpException::conflict(HrDates::isoDay($date) . ' is already a holiday');
        }
        return $this->orm->publicHoliday->create(['data' => ['date' => $date, 'nameAr' => $dto['nameAr'], 'nameEn' => $dto['nameEn']]]);
    }

    public function removeHoliday(string $id): array
    {
        if (!$this->orm->publicHoliday->findUnique(['where' => ['id' => $id]])) throw HttpException::notFound('Holiday not found');
        $this->orm->publicHoliday->delete(['where' => ['id' => $id]]);
        return ['success' => true];
    }

    // --- balances -----------------------------------------------------------

    /** What is left on a balance. */
    public static function remainingOf(array $b): string
    {
        return Dec::sub(Dec::sub(Dec::add($b['entitledDays'], $b['carriedOverDays']), Dec::neg($b['adjustmentDays'])), $b['usedDays']);
    }

    /** Entitlements are kept in half days. */
    private static function half(string $n): string
    {
        return Dec::div(Dec::round(Dec::mul($n, 2), 0), 2);
    }

    /** The balance row for a person, type and year, created on first need. */
    public function ensureBalance(string $userId, array $type, int $year, \DateTimeInterface $hireDate): array
    {
        $key = ['userId_leaveTypeId_year' => ['userId' => $userId, 'leaveTypeId' => $type['id'], 'year' => $year]];
        $existing = $this->orm->leaveBalance->findUnique(['where' => $key]);
        if ($existing) return $existing;

        $hireYear = (int)$hireDate->format('Y');
        $months = $hireYear > $year ? 0 : ($hireYear < $year ? 12 : 12 - ((int)$hireDate->format('n') - 1));
        $entitled = self::half(Dec::div(Dec::mul($type['annualDays'], (string)$months), 12));

        $previous = $this->orm->leaveBalance->findUnique(['where' => ['userId_leaveTypeId_year' => ['userId' => $userId, 'leaveTypeId' => $type['id'], 'year' => $year - 1]]]);
        $carried = '0';
        if ($previous) $carried = Dec::max('0', Dec::min(self::remainingOf($previous), $type['maxCarryOverDays']));
        try {
            return $this->orm->leaveBalance->create(['data' => [
                'userId' => $userId, 'leaveTypeId' => $type['id'], 'year' => $year, 'entitledDays' => $entitled, 'carriedOverDays' => $carried,
            ]]);
        } catch (PrismaError $e) {
            if ($e->prismaCode !== 'P2002') throw $e;
            return $this->orm->leaveBalance->findUniqueOrThrow(['where' => $key]);
        }
    }

    public function generateBalances(int $year): array
    {
        $profiles = $this->orm->employeeProfile->findMany(['where' => ['status' => ['not' => 'TERMINATED']], 'select' => ['userId' => true, 'hireDate' => true]]);
        $types = $this->orm->leaveType->findMany(['where' => ['isActive' => true, 'deductsBalance' => true]]);
        $before = $this->orm->leaveBalance->count(['where' => ['year' => $year]]);
        foreach ($profiles as $p) {
            foreach ($types as $t) $this->ensureBalance($p['userId'], $t, $year, $p['hireDate']);
        }
        $after = $this->orm->leaveBalance->count(['where' => ['year' => $year]]);
        return ['year' => $year, 'created' => $after - $before];
    }

    public function balancesFor(string $userId, int $year): array
    {
        return $this->balances($year, $userId);
    }

    public function balances(int $year, ?string $userId = null): array
    {
        $rows = $this->orm->leaveBalance->findMany([
            'where' => ['year' => $year] + ($userId ? ['userId' => $userId] : []),
            'orderBy' => [['user' => ['fullName' => 'asc']], ['leaveType' => ['code' => 'asc']]],
            'include' => ['leaveType' => true, 'user' => ['select' => ['id' => true, 'fullName' => true]]],
        ]);
        $pending = $this->pendingDays($year, array_column($rows, 'userId'));
        return array_map(fn ($r) => $r + [
            'remaining' => self::remainingOf($r),
            'pending' => $pending["{$r['userId']}:{$r['leaveTypeId']}"] ?? '0',
        ], $rows);
    }

    public function adjustBalance(string $id, array $dto): array
    {
        $balance = $this->orm->leaveBalance->findUnique(['where' => ['id' => $id]]);
        if (!$balance) throw HttpException::notFound('Leave balance not found');
        $next = Dec::norm($dto['adjustmentDays']);
        $total = Dec::add(Dec::add($balance['entitledDays'], $balance['carriedOverDays']), $next);
        if (Dec::lt($total, $balance['usedDays'])) throw HttpException::badRequest('That would leave less than the days already taken');
        return $this->orm->leaveBalance->update(['where' => ['id' => $id], 'data' => ['adjustmentDays' => $next, 'adjustmentNote' => $dto['adjustmentNote']]]);
    }

    // --- requests -----------------------------------------------------------

    private static function parseDay(?string $v): ?\DateTimeImmutable
    {
        if ($v === null || $v === '') return null;
        try {
            return HrDates::dayOf($v);
        } catch (\Throwable) {
            return null;
        }
    }

    public function list(Page $p, array $q): array
    {
        $status = in_array($q['status'] ?? null, $this->enum('LeaveStatus'), true) ? $q['status'] : null;
        $from = self::parseDay($q['from'] ?? null);
        $to = self::parseDay($q['to'] ?? null);
        $where = [];
        if ($status) $where['status'] = $status;
        if (!empty($q['userId'])) $where['userId'] = $q['userId'];
        if ($to) $where['startDate'] = ['lte' => $to];
        if ($from) $where['endDate'] = ['gte' => $from];
        if ($p->q !== null) $where['OR'] = [['reference' => ['contains' => $p->q]], ['user' => ['fullName' => ['contains' => $p->q]]]];
        $items = $this->orm->leaveRequest->findMany([
            'where' => $where, 'skip' => $p->skip(), 'take' => $p->pageSize,
            'orderBy' => [['startDate' => 'desc'], ['createdAt' => 'desc']], 'include' => self::REQUEST_INCLUDE,
        ]);
        return $p->envelope($items, $this->orm->leaveRequest->count(['where' => $where]));
    }

    /** The pending requests this person may decide. */
    public function inbox(array $actor): array
    {
        $decidesAll = App::permissions()->has($actor, 'hr.decideLeave');
        $where = ['status' => 'PENDING'];
        if ($actor['role'] !== 'SENIOR_MANAGEMENT') $where['userId'] = ['not' => $actor['sub']];
        if (!$decidesAll) {
            $where['user'] = ['employeeProfile' => ['is' => ['OR' => [
                ['managerId' => $actor['sub']],
                ['department' => ['is' => ['managerId' => $actor['sub']]]],
            ]]]];
        }
        return $this->orm->leaveRequest->findMany(['where' => $where, 'orderBy' => ['startDate' => 'asc'], 'include' => self::REQUEST_INCLUDE]);
    }

    /** Files a request, for oneself or (HR) on someone's behalf. Everything the decision depends on is checked here. */
    public function create(string $userId, array $dto, array $actor): array
    {
        $profile = $this->orm->employeeProfile->findUnique(['where' => ['userId' => $userId], 'select' => ['status' => true, 'hireDate' => true, 'terminationDate' => true]]);
        if (!$profile || $profile['status'] === 'TERMINATED') throw HttpException::badRequest('There is no current employee file for this person');
        $type = $this->orm->leaveType->findUnique(['where' => ['id' => $dto['leaveTypeId']]]);
        if (!$type || !$type['isActive']) throw HttpException::badRequest('That leave type is not available');

        $start = HrDates::dayOf($dto['startDate']);
        $end = HrDates::dayOf($dto['endDate']);
        if ($end < $start) throw HttpException::badRequest('The leave ends before it starts');
        if (HrDates::calendarDays($start, $end) > HrDates::MAX_SPAN_DAYS) throw HttpException::badRequest('A leave cannot be longer than a year');
        if ($start->format('Y') !== $end->format('Y')) throw HttpException::badRequest('A leave cannot cross the new year; file one request per year');
        if ($start < $profile['hireDate']) throw HttpException::badRequest('The leave starts before the hiring date');
        $halfDay = !empty($dto['halfDay']);
        if ($halfDay && HrDates::isoDay($start) !== HrDates::isoDay($end)) throw HttpException::badRequest('A half day starts and ends on the same day');

        $workDays = $this->workingDaysBetween($start, $end);
        $days = $halfDay ? ($workDays ? '0.5' : '0') : (string)count($workDays);
        if (Dec::isZero($days)) throw HttpException::badRequest('Those dates are all rest days or public holidays');

        $clash = $this->orm->leaveRequest->findFirst([
            'where' => ['userId' => $userId, 'status' => ['in' => ['PENDING', 'APPROVED']], 'startDate' => ['lte' => $end], 'endDate' => ['gte' => $start]],
            'select' => ['reference' => true],
        ]);
        if ($clash) throw HttpException::conflict("These dates overlap leave {$clash['reference']}");

        if ($type['deductsBalance']) {
            $year = (int)$start->format('Y');
            $balance = $this->ensureBalance($userId, $type, $year, $profile['hireDate']);
            $pending = $this->pendingDays($year, [$userId])["$userId:{$type['id']}"] ?? '0';
            $available = Dec::sub(self::remainingOf($balance), $pending);
            if (Dec::gt($days, $available)) throw HttpException::badRequest("Only $available days of {$type['nameEn']} are left");
        }

        return App::reference()->withReference('leaveRequest', fn (string $reference) => $this->orm->leaveRequest->create([
            'data' => array_filter([
                'reference' => $reference, 'userId' => $userId, 'leaveTypeId' => $type['id'], 'startDate' => $start, 'endDate' => $end,
                'halfDay' => $halfDay, 'days' => $days, 'reason' => $dto['reason'] ?? null, 'requestedById' => $actor['sub'],
            ], fn ($v) => $v !== null),
            'include' => self::REQUEST_INCLUDE,
        ]));
    }

    /**
     * Approves a pending request in one transaction: the conditional status flip, the balance
     * draw and the attendance register. A day already PRESENT is left alone and reported back.
     */
    public function approve(string $id, array $dto, array $actor): array
    {
        $request = $this->findWithOwner($id);
        if ($request['status'] !== 'PENDING') throw HttpException::badRequest('Only a pending request can be approved');
        $this->assertMayDecide($request, $actor);
        $type = $request['leaveType'];
        $profile = $request['user']['employeeProfile'];
        $year = (int)$request['startDate']->format('Y');
        if ($type['deductsBalance'] && $profile) $this->ensureBalance($request['userId'], $type, $year, $profile['hireDate']);
        $days = $this->workingDaysBetween($request['startDate'], $request['endDate']);

        $skippedDays = $this->orm->transaction(function (Orm $tx) use ($id, $dto, $actor, $request, $type, $year, $days) {
            $upd = ['status' => 'APPROVED', 'decidedById' => $actor['sub'], 'decidedAt' => Orm::now()];
            if (array_key_exists('note', $dto)) $upd['decisionNote'] = $dto['note'];
            if ($tx->leaveRequest->updateMany(['where' => ['id' => $id, 'status' => 'PENDING'], 'data' => $upd])['count'] === 0) {
                throw HttpException::conflict('This request was just decided');
            }
            if ($type['deductsBalance']) {
                $balance = $tx->leaveBalance->update([
                    'where' => ['userId_leaveTypeId_year' => ['userId' => $request['userId'], 'leaveTypeId' => $type['id'], 'year' => $year]],
                    'data' => ['usedDays' => ['increment' => $request['days']]],
                ]);
                if (Dec::lt(self::remainingOf($balance), 0)) throw HttpException::badRequest("Not enough {$type['nameEn']} left to approve this");
            }
            $existing = $days ? $tx->attendance->findMany(['where' => ['userId' => $request['userId'], 'date' => ['in' => $days]], 'select' => ['date' => true, 'status' => true]]) : [];
            $present = [];
            foreach ($existing as $a) if ($a['status'] === 'PRESENT') $present[HrDates::isoDay($a['date'])] = true;
            $skipped = [];
            foreach ($days as $date) {
                if (isset($present[HrDates::isoDay($date)])) {
                    $skipped[] = HrDates::isoDay($date);
                    continue;
                }
                $data = ['status' => $type['attendanceStatus'], 'leaveRequestId' => $id, 'recordedById' => $actor['sub'], 'notes' => $request['reference'], 'checkInAt' => null, 'checkOutAt' => null];
                $tx->attendance->upsert([
                    'where' => ['userId_date' => ['userId' => $request['userId'], 'date' => $date]],
                    'create' => ['userId' => $request['userId'], 'date' => $date] + $data,
                    'update' => $data,
                ]);
            }
            return $skipped;
        });

        $updated = $this->orm->leaveRequest->findUniqueOrThrow(['where' => ['id' => $id], 'include' => self::REQUEST_INCLUDE]);
        return $updated + ['skippedDays' => $skippedDays];
    }

    public function reject(string $id, array $dto, array $actor): array
    {
        $request = $this->findWithOwner($id);
        if ($request['status'] !== 'PENDING') throw HttpException::badRequest('Only a pending request can be rejected');
        $this->assertMayDecide($request, $actor);
        $n = $this->orm->leaveRequest->updateMany([
            'where' => ['id' => $id, 'status' => 'PENDING'],
            'data' => ['status' => 'REJECTED', 'decidedById' => $actor['sub'], 'decidedAt' => Orm::now(), 'decisionNote' => $dto['note']],
        ]);
        if ($n['count'] === 0) throw HttpException::conflict('This request was just decided');
        return $this->orm->leaveRequest->findUniqueOrThrow(['where' => ['id' => $id], 'include' => self::REQUEST_INCLUDE]);
    }

    /** Cancels a request; an approved one gives its days back and removes exactly the register rows it wrote. */
    public function cancel(string $id, array $actor, ?string $note = null): array
    {
        $request = $this->orm->leaveRequest->findUnique(['where' => ['id' => $id], 'include' => ['leaveType' => true]]);
        if (!$request) throw HttpException::notFound('Leave request not found');
        $data = ['status' => 'CANCELLED', 'decidedById' => $actor['sub'], 'decidedAt' => Orm::now()];
        if ($note !== null) $data['decisionNote'] = $note;
        if ($request['status'] === 'PENDING') {
            if ($this->orm->leaveRequest->updateMany(['where' => ['id' => $id, 'status' => 'PENDING'], 'data' => $data])['count'] === 0) {
                throw HttpException::conflict('This request was just decided');
            }
        } elseif ($request['status'] === 'APPROVED') {
            $this->orm->transaction(function (Orm $tx) use ($id, $request, $data) {
                if ($tx->leaveRequest->updateMany(['where' => ['id' => $id, 'status' => 'APPROVED'], 'data' => $data])['count'] === 0) {
                    throw HttpException::conflict('This request was just cancelled');
                }
                if ($request['leaveType']['deductsBalance']) {
                    $tx->leaveBalance->updateMany([
                        'where' => ['userId' => $request['userId'], 'leaveTypeId' => $request['leaveTypeId'], 'year' => (int)$request['startDate']->format('Y')],
                        'data' => ['usedDays' => ['decrement' => $request['days']]],
                    ]);
                }
                $tx->attendance->deleteMany(['where' => ['leaveRequestId' => $id]]);
            });
        } else {
            throw HttpException::badRequest('This request is already closed');
        }
        return $this->orm->leaveRequest->findUniqueOrThrow(['where' => ['id' => $id], 'include' => self::REQUEST_INCLUDE]);
    }

    /** The owner withdraws their own request: while pending, or once approved as long as it has not started. */
    public function cancelOwn(string $id, array $actor): array
    {
        $request = $this->orm->leaveRequest->findUnique(['where' => ['id' => $id]]);
        if (!$request || $request['userId'] !== $actor['sub']) throw HttpException::notFound('Leave request not found');
        if ($request['status'] === 'APPROVED' && $request['startDate'] <= HrDates::dayOf(Orm::now())) {
            throw HttpException::badRequest('A leave that has started can only be cancelled by HR');
        }
        return $this->cancel($id, $actor, 'Withdrawn by the employee');
    }

    /**
     * Working days of approved unpaid leave inside [start, end], per person.
     *
     * @param list<string> $userIds
     * @return array<string,int|float>
     */
    public function unpaidDaysIn(array $userIds, \DateTimeInterface $start, \DateTimeInterface $end): array
    {
        $result = [];
        if (!$userIds) return $result;
        $requests = $this->orm->leaveRequest->findMany(['where' => [
            'userId' => ['in' => $userIds], 'status' => 'APPROVED', 'leaveType' => ['isPaid' => false],
            'startDate' => ['lte' => $end], 'endDate' => ['gte' => $start],
        ]]);
        foreach ($requests as $r) {
            $clip = HrDates::overlap(['start' => $start, 'end' => $end], ['start' => $r['startDate'], 'end' => $r['endDate']]);
            if (!$clip) continue;
            $days = $r['halfDay'] ? 0.5 : count($this->workingDaysBetween($clip['start'], $clip['end']));
            $result[$r['userId']] = ($result[$r['userId']] ?? 0) + $days;
        }
        return $result;
    }

    // --- helpers ------------------------------------------------------------

    /** @return list<string> */
    private function enum(string $name): array
    {
        return (require dirname(__DIR__) . '/Generated/schema.php')['enums'][$name];
    }

    /**
     * Days asked for but not decided, per "userId:leaveTypeId".
     *
     * @param list<string> $userIds
     * @return array<string,string>
     */
    private function pendingDays(int $year, array $userIds): array
    {
        $map = [];
        if (!$userIds) return $map;
        $rows = $this->orm->leaveRequest->findMany([
            'where' => [
                'status' => 'PENDING', 'userId' => ['in' => array_values(array_unique($userIds))],
                'startDate' => ['gte' => new \DateTimeImmutable("$year-01-01", Orm::utc()), 'lte' => new \DateTimeImmutable("$year-12-31", Orm::utc())],
            ],
            'select' => ['userId' => true, 'leaveTypeId' => true, 'days' => true],
        ]);
        foreach ($rows as $r) {
            $key = "{$r['userId']}:{$r['leaveTypeId']}";
            $map[$key] = Dec::add($map[$key] ?? '0', $r['days']);
        }
        return $map;
    }

    private function findWithOwner(string $id): array
    {
        $request = $this->orm->leaveRequest->findUnique([
            'where' => ['id' => $id],
            'include' => [
                'leaveType' => true,
                'user' => ['select' => [
                    'id' => true,
                    'employeeProfile' => ['select' => ['managerId' => true, 'hireDate' => true, 'department' => ['select' => ['managerId' => true]]]],
                ]],
            ],
        ]);
        return $request ?? throw HttpException::notFound('Leave request not found');
    }

    /** Whoever holds hr.decideLeave, or the person's own line manager or department head; never the requester (senior management excepted). */
    public function assertMayDecide(array $request, array $actor): void
    {
        if ($request['userId'] === $actor['sub'] && $actor['role'] !== 'SENIOR_MANAGEMENT') {
            throw HttpException::forbidden('You cannot decide your own leave');
        }
        $profile = $request['user']['employeeProfile'];
        if (($profile['managerId'] ?? null) === $actor['sub'] || ($profile['department']['managerId'] ?? null) === $actor['sub']) return;
        if (App::permissions()->has($actor, 'hr.decideLeave')) return;
        throw HttpException::forbidden("You do not decide this person's leave");
    }
}
