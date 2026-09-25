import { RoleName } from '../../generated/prisma/enums';

/**
 * A `where` fragment for user queries that list staff: portal logins
 * (role CUSTOMER) are accounts, not employees, and must never appear in a
 * roster, a register, a picker or a report about people.
 */
export const STAFF_ONLY = {
  role: { name: { not: RoleName.CUSTOMER } },
} as const;
