import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'rateLimit';

export interface RateLimitOptions {
  limit: number;
  windowSeconds: number;
}

// Redis INCR/EXPIRE limiter keyed by route + client IP. Applied per-route —
// there's no global default, since login/OTP need tighter limits than
// ordinary traffic.
export const RateLimit = (limit: number, windowSeconds: number) =>
  SetMetadata(RATE_LIMIT_KEY, {
    limit,
    windowSeconds,
  } satisfies RateLimitOptions);
