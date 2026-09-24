import { BadRequestException } from '@nestjs/common';
import {
  CorrectiveActionKind as K,
  CorrectiveActionStatus as S,
} from '../../generated/prisma/enums';
import { ncrCloseBlockers, outcomeFor, scoreAudit } from './qa-scoring';
import { ncrStatusFor } from './ncr.service';

/**
 * How a QA audit is graded (weighted, N/A excluded, a critical failure
 * fails it outright), when a non-conformance may be closed, and how its
 * status follows its corrective actions.
 */
describe('QA scoring', () => {
  const items = [
    { id: 'a', weight: 3, isCritical: true },
    { id: 'b', weight: 1, isCritical: false },
    { id: 'c', weight: 1, isCritical: false },
  ];

  it('weights the score and leaves not-applicable items out of both sides', () => {
    const r = scoreAudit(items, [
      { itemId: 'a', result: 'PASS' },
      { itemId: 'b', result: 'FAIL' },
      { itemId: 'c', result: 'NOT_APPLICABLE' },
    ]);
    expect(r.score).toBe(75);
    expect(r.criticalFailures).toBe(0);
    expect(r.failures).toBe(1);
  });

  it('refuses to score an audit where nothing applied', () => {
    expect(() =>
      scoreAudit(items, [
        { itemId: 'a', result: 'NOT_APPLICABLE' },
        { itemId: 'b', result: 'NOT_APPLICABLE' },
        { itemId: 'c', result: 'NOT_APPLICABLE' },
      ]),
    ).toThrow(BadRequestException);
  });

  it('fails on a critical failure even with a high score', () => {
    expect(outcomeFor(95, 80, 1, 1)).toBe('FAIL');
  });

  it('fails under the pass mark, is conditional with a minor failure, passes clean', () => {
    expect(outcomeFor(79.99, 80, 0, 2)).toBe('FAIL');
    expect(outcomeFor(85, 80, 0, 1)).toBe('CONDITIONAL');
    expect(outcomeFor(100, 80, 0, 0)).toBe('PASS');
  });

  it('will not close an NCR without a root cause and a verified corrective action', () => {
    expect(
      ncrCloseBlockers({ rootCause: null }, [
        { kind: K.CORRECTION, status: S.VERIFIED },
      ]),
    ).toEqual(['ROOT_CAUSE', 'NEEDS_CORRECTIVE']);
    expect(
      ncrCloseBlockers({ rootCause: 'Bait stations not rotated' }, [
        { kind: K.CORRECTIVE, status: S.DONE },
      ]),
    ).toContain('UNVERIFIED_ACTIONS');
    expect(
      ncrCloseBlockers({ rootCause: 'Bait stations not rotated' }, [
        { kind: K.CORRECTIVE, status: S.VERIFIED },
        { kind: K.PREVENTIVE, status: S.CANCELLED },
      ]),
    ).toEqual([]);
  });

  it('moves the NCR with its actions: open, planned, awaiting verification', () => {
    expect(ncrStatusFor([])).toBe('OPEN');
    expect(ncrStatusFor([{ status: S.CANCELLED }])).toBe('OPEN');
    expect(ncrStatusFor([{ status: S.DONE }, { status: S.OPEN }])).toBe(
      'ACTION_PLANNED',
    );
    expect(ncrStatusFor([{ status: S.DONE }, { status: S.VERIFIED }])).toBe(
      'VERIFICATION',
    );
  });
});
