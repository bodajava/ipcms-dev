import {
  dayOf,
  isoDay,
  monthBounds,
  overlap,
  restDaysFrom,
  workingDays,
} from './hr-dates';

/**
 * Leave counts and payroll months are calendar days at midnight UTC. A form's
 * 'YYYY-MM-DD' must name that day, never the day before in some timezone, and
 * a leave's working days skip the weekly rest day and public holidays.
 */
describe('hr dates', () => {
  it('keeps a bare date on the day it names', () => {
    expect(isoDay(dayOf('2026-10-01'))).toBe('2026-10-01');
    expect(isoDay(dayOf('2026-10-01T23:30:00.000Z'))).toBe('2026-10-01');
  });

  it('counts working days without Fridays and public holidays', () => {
    // Thu 1 Oct .. Wed 7 Oct 2026: Friday the 2nd is rest, the 6th a holiday.
    const days = workingDays(
      dayOf('2026-10-01'),
      dayOf('2026-10-07'),
      [5],
      [dayOf('2026-10-06')],
    );
    expect(days.map(isoDay)).toEqual([
      '2026-10-01',
      '2026-10-03',
      '2026-10-04',
      '2026-10-05',
      '2026-10-07',
    ]);
  });

  it('gives inclusive month bounds, including leap February', () => {
    const { start, end } = monthBounds(2028, 2);
    expect(isoDay(start)).toBe('2028-02-01');
    expect(isoDay(end)).toBe('2028-02-29');
  });

  it('finds the overlap of two ranges, or none', () => {
    const month = monthBounds(2026, 9);
    const clip = overlap(month, {
      start: dayOf('2026-08-20'),
      end: dayOf('2026-09-03'),
    });
    expect(clip && isoDay(clip.end)).toBe('2026-09-03');
    expect(
      overlap(month, { start: dayOf('2026-10-01'), end: dayOf('2026-10-02') }),
    ).toBeNull();
  });

  it('falls back to Friday when the stored rest days are unusable', () => {
    expect(restDaysFrom([5, 6])).toEqual([5, 6]);
    expect(restDaysFrom('Friday')).toEqual([5]);
    expect(restDaysFrom([9])).toEqual([5]);
  });
});
