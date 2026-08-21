import { StaffService } from './staff.module';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * "Expired" is a fact about today, not a column.
 *
 * The distinction that matters: a credential with no expiry date does not
 * expire, which is not the same as one whose date has passed. Collapsing the
 * two would either ground staff who are perfectly licensed, or clear staff
 * whose licence has lapsed — and this is a licensed trade.
 */
const day = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * day);

function serviceWith(credentials: { name: string; expiresOn: Date | null }[]) {
  const rows = credentials.map((c, i) => ({
    id: `c${i}`,
    name: c.name,
    kind: 'LICENCE',
    issuer: null,
    expiresOn: c.expiresOn,
    user: { id: 'u1', fullName: 'Tech', role: { name: 'TECHNICIAN' } },
  }));
  const prisma = {
    staffCredential: {
      // The query filters out null expiries itself; this stands in for the
      // rows it would return.
      findMany: () => Promise.resolve(rows.filter((r) => r.expiresOn !== null)),
    },
    user: {
      findMany: () =>
        Promise.resolve([
          {
            id: 'u1',
            fullName: 'Tech',
            email: 't@x.y',
            role: { name: 'TECHNICIAN' },
            credentials: credentials.map((c, i) => ({
              id: `c${i}`,
              name: c.name,
              expiresOn: c.expiresOn,
            })),
          },
        ]),
    },
  } as unknown as PrismaService;
  return new StaffService(prisma);
}

describe('StaffService — credential expiry', () => {
  it('marks a lapsed credential expired', async () => {
    const svc = serviceWith([{ name: 'Licence', expiresOn: inDays(-1) }]);
    const [user] = await svc.staff();
    expect(user.credentials[0].expired).toBe(true);
  });

  it('does not mark a credential without an expiry date as expired', async () => {
    const svc = serviceWith([{ name: 'IPM training', expiresOn: null }]);
    const [user] = await svc.staff();
    expect(user.credentials[0].expired).toBe(false);
    expect(user.credentials[0].expiringSoon).toBe(false);
  });

  it('flags one lapsing inside the window as expiring, not expired', async () => {
    const svc = serviceWith([{ name: 'Licence', expiresOn: inDays(30) }]);
    const [user] = await svc.staff();
    expect(user.credentials[0].expired).toBe(false);
    expect(user.credentials[0].expiringSoon).toBe(true);
  });

  it('leaves one far in the future alone', async () => {
    const svc = serviceWith([{ name: 'Licence', expiresOn: inDays(365) }]);
    const [user] = await svc.staff();
    expect(user.credentials[0].expiringSoon).toBe(false);
  });

  it('reports lapsed and lapsing together, so nobody is missed', async () => {
    const svc = serviceWith([
      { name: 'Lapsed', expiresOn: inDays(-5) },
      { name: 'Soon', expiresOn: inDays(20) },
    ]);
    const rows = await svc.expiringCredentials();
    expect(rows.map((r) => r.name).sort()).toEqual(['Lapsed', 'Soon']);
    expect(rows.find((r) => r.name === 'Lapsed')!.expired).toBe(true);
    expect(rows.find((r) => r.name === 'Soon')!.expired).toBe(false);
  });
});

/**
 * Attendance (§2 متابعة الحضور).
 *
 * The distinction these protect: nobody having recorded a person yet is not
 * the same as that person being absent. Reporting an unrecorded row as an
 * absence would be a supervisor's first wrong number of the morning.
 */
describe('StaffService — attendance register', () => {
  function stub(rows: { userId: string; status: string }[]) {
    const prisma = {
      user: {
        findMany: () =>
          Promise.resolve([
            { id: 'u1', fullName: 'Tech One', role: { name: 'TECHNICIAN' } },
            { id: 'u2', fullName: 'Tech Two', role: { name: 'TECHNICIAN' } },
          ]),
      },
      attendance: {
        findMany: () =>
          Promise.resolve(
            rows.map((r) => ({
              ...r,
              checkInAt: null,
              checkOutAt: null,
              notes: null,
            })),
          ),
      },
    } as unknown as PrismaService;
    return new StaffService(prisma);
  }

  it('reports someone with no record as unrecorded, not absent', async () => {
    const { people } = await stub([
      { userId: 'u1', status: 'PRESENT' },
    ]).attendanceFor();
    const two = people.find((p) => p.userId === 'u2')!;
    expect(two.status).toBeNull();
    expect(two.status).not.toBe('ABSENT');
  });

  it('lists everyone active, recorded or not', async () => {
    const { people } = await stub([]).attendanceFor();
    expect(people).toHaveLength(2);
    expect(people.every((p) => p.status === null)).toBe(true);
  });

  it('carries the recorded status through', async () => {
    const { people } = await stub([
      { userId: 'u1', status: 'LEAVE' },
      { userId: 'u2', status: 'PRESENT' },
    ]).attendanceFor();
    expect(people.find((p) => p.userId === 'u1')!.status).toBe('LEAVE');
    expect(people.find((p) => p.userId === 'u2')!.status).toBe('PRESENT');
  });

  it('normalises the day, so any moment on it lands on the same register', async () => {
    // Two calls with different times of day must return the same date key.
    const svc = stub([]);
    const morning = await svc.attendanceFor('2026-08-21T06:00:00Z');
    const evening = await svc.attendanceFor('2026-08-21T21:30:00Z');
    expect(morning.date).toBe(evening.date);
  });
});
