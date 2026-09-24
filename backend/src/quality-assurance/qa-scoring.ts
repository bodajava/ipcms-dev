import { BadRequestException } from '@nestjs/common';
import {
  ChecklistResult,
  CorrectiveActionKind,
  CorrectiveActionStatus,
  QualityAuditOutcome,
} from '../../generated/prisma/enums';

/**
 * How an audit is graded, and when a non-conformance may be closed. Pure
 * functions: the frontend's live score mirrors scoreAudit, and the specs pin
 * both.
 */

export interface ScoredItem {
  id: string;
  weight: number;
  isCritical: boolean;
}

export interface ScoredAnswer {
  itemId: string;
  result: ChecklistResult;
}

/**
 * Score = weight passed ÷ weight answered PASS or FAIL × 100, to 2 dp.
 * NOT_APPLICABLE items drop out of both sides, so an audit of a site with no
 * kitchen is not marked down for the kitchen. All-N/A cannot be scored.
 */
export function scoreAudit(items: ScoredItem[], answers: ScoredAnswer[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  let passed = 0;
  let counted = 0;
  let criticalFailures = 0;
  let failures = 0;
  for (const a of answers) {
    const item = byId.get(a.itemId);
    if (!item || a.result === ChecklistResult.NOT_APPLICABLE) continue;
    const w = Math.max(1, item.weight);
    counted += w;
    if (a.result === ChecklistResult.PASS) passed += w;
    else {
      failures += 1;
      if (item.isCritical) criticalFailures += 1;
    }
  }
  if (counted === 0) {
    throw new BadRequestException(
      'Every item is not applicable, so there is nothing to score',
    );
  }
  const score = Math.round((passed / counted) * 10000) / 100;
  return { score, criticalFailures, failures };
}

/**
 * FAIL on any critical failure or a score under the pass mark; CONDITIONAL
 * when it passed on score but something failed; otherwise PASS.
 */
export function outcomeFor(
  score: number,
  passMark: number,
  criticalFailures: number,
  failures: number,
): QualityAuditOutcome {
  if (criticalFailures > 0 || score < passMark) return QualityAuditOutcome.FAIL;
  if (failures > 0) return QualityAuditOutcome.CONDITIONAL;
  return QualityAuditOutcome.PASS;
}

/** Why a non-conformance cannot close yet, as codes the UI translates. */
export type CloseBlocker =
  'ROOT_CAUSE' | 'NEEDS_CORRECTIVE' | 'UNVERIFIED_ACTIONS' | 'NONE_VERIFIED';

const BLOCKER_TEXT: Record<CloseBlocker, string> = {
  ROOT_CAUSE: 'record the root cause',
  NEEDS_CORRECTIVE: 'add a corrective or preventive action',
  UNVERIFIED_ACTIONS: 'every action must be verified or cancelled',
  NONE_VERIFIED: 'at least one action must be verified effective',
};

/**
 * The rule complaints.resolve applies, made stricter: a non-conformance is
 * closed only with a root cause, at least one action that removes or
 * prevents the cause, every action verified or cancelled, and at least one
 * verified.
 */
export function ncrCloseBlockers(
  ncr: { rootCause: string | null },
  actions: { kind: CorrectiveActionKind; status: CorrectiveActionStatus }[],
): CloseBlocker[] {
  const reasons: CloseBlocker[] = [];
  if (!ncr.rootCause || ncr.rootCause.trim().length < 5) {
    reasons.push('ROOT_CAUSE');
  }
  const live = actions.filter(
    (a) => a.status !== CorrectiveActionStatus.CANCELLED,
  );
  if (
    !live.some(
      (a) =>
        a.kind === CorrectiveActionKind.CORRECTIVE ||
        a.kind === CorrectiveActionKind.PREVENTIVE,
    )
  ) {
    reasons.push('NEEDS_CORRECTIVE');
  }
  if (live.some((a) => a.status !== CorrectiveActionStatus.VERIFIED)) {
    reasons.push('UNVERIFIED_ACTIONS');
  }
  if (!live.some((a) => a.status === CorrectiveActionStatus.VERIFIED)) {
    reasons.push('NONE_VERIFIED');
  }
  return reasons;
}

export function assertNcrClosable(
  ncr: { rootCause: string | null },
  actions: { kind: CorrectiveActionKind; status: CorrectiveActionStatus }[],
) {
  const reasons = ncrCloseBlockers(ncr, actions);
  if (reasons.length) {
    throw new BadRequestException(
      `This non-conformance cannot be closed yet: ${reasons.map((r) => BLOCKER_TEXT[r]).join('; ')}`,
    );
  }
}
