import { BadRequestException } from '@nestjs/common';

/**
 * Every item on the checklist answered, and nothing that is not on it. A
 * partially filled checklist that still counts is worse than none: it looks
 * complete. Shared by the supervisor's job checklist and the QA audit.
 */
export function assertAllAnswered(
  items: readonly { id: string }[],
  answers: readonly { itemId: string }[],
) {
  const itemIds = new Set(items.map((i) => i.id));
  if (answers.some((a) => !itemIds.has(a.itemId))) {
    throw new BadRequestException(
      'An answer refers to an item that is not on this checklist',
    );
  }
  const seen = new Set<string>();
  for (const a of answers) {
    if (seen.has(a.itemId)) {
      throw new BadRequestException('An item was answered twice');
    }
    seen.add(a.itemId);
  }
  const missing = items.filter((i) => !seen.has(i.id));
  if (missing.length > 0) {
    throw new BadRequestException(
      `Answer every item before submitting — ${missing.length} still unanswered`,
    );
  }
}
