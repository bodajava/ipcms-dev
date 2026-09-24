import type { PrismaClient } from '../../generated/prisma/client';
import { AttendanceStatus } from '../../generated/prisma/enums';

/**
 * The leave types every install starts with. Plain TypeScript with no Nest
 * imports so the seeds can load it too.
 *
 * Egyptian labour law sets 21 days' annual leave (more with tenure or age)
 * and up to 6 casual days inside it; the company adjusts both from the leave
 * screen. Sick leave is paid on a medical note and does not draw on a
 * balance; unpaid leave is docked in payroll.
 */
export const DEFAULT_LEAVE_TYPES = [
  {
    code: 'ANNUAL',
    nameAr: 'إجازة اعتيادية',
    nameEn: 'Annual leave',
    annualDays: 21,
    maxCarryOverDays: 7,
    isPaid: true,
    deductsBalance: true,
    requiresDocument: false,
    attendanceStatus: AttendanceStatus.LEAVE,
  },
  {
    code: 'CASUAL',
    nameAr: 'إجازة عارضة',
    nameEn: 'Casual leave',
    annualDays: 6,
    maxCarryOverDays: 0,
    isPaid: true,
    deductsBalance: true,
    requiresDocument: false,
    attendanceStatus: AttendanceStatus.LEAVE,
  },
  {
    code: 'SICK',
    nameAr: 'إجازة مرضية',
    nameEn: 'Sick leave',
    annualDays: 0,
    maxCarryOverDays: 0,
    isPaid: true,
    deductsBalance: false,
    requiresDocument: true,
    attendanceStatus: AttendanceStatus.SICK,
  },
  {
    code: 'UNPAID',
    nameAr: 'إجازة بدون أجر',
    nameEn: 'Unpaid leave',
    annualDays: 0,
    maxCarryOverDays: 0,
    isPaid: false,
    deductsBalance: false,
    requiresDocument: false,
    attendanceStatus: AttendanceStatus.LEAVE,
  },
] as const;

/**
 * Creates whichever default leave type is missing, matched by code. Never
 * updates one: an HR officer may have changed the entitlement, and a restart
 * must not undo that.
 */
export async function ensureLeaveTypes(
  prisma: Pick<PrismaClient, 'leaveType'>,
) {
  const existing = await prisma.leaveType.findMany({ select: { code: true } });
  const have = new Set(existing.map((t) => t.code));
  let created = 0;
  for (const type of DEFAULT_LEAVE_TYPES) {
    if (have.has(type.code)) continue;
    await prisma.leaveType.create({ data: { ...type } });
    created++;
  }
  return { created };
}
