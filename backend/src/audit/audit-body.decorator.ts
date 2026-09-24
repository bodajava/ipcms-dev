import { SetMetadata } from '@nestjs/common';

export const AUDIT_BODY = 'auditBody';

/**
 * Replaces what the audit log keeps of a request body. For endpoints whose
 * body is bulk data rather than a decision (a 2000-row PDF export), the log
 * should say what was done, not store the payload again.
 */
export const AuditBody = (summarize: (body: unknown) => unknown) =>
  SetMetadata(AUDIT_BODY, summarize);
