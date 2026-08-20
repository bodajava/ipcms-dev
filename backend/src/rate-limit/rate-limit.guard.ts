import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { RedisService } from '../redis/redis.service';
import { RATE_LIMIT_KEY, RateLimitOptions } from './rate-limit.decorator';

// Deliberately generous: this exists to stop scraping and runaway clients,
// not to shape normal traffic. Override with RATE_LIMIT_DEFAULT if a
// deployment needs it tighter.
const DEFAULT_LIMIT: RateLimitOptions = {
  limit: Number(process.env.RATE_LIMIT_DEFAULT ?? 600),
  windowSeconds: 60,
};

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.getAllAndOverride<
      RateLimitOptions | undefined
    >(RATE_LIMIT_KEY, [context.getHandler(), context.getClass()]);
    const request = context.switchToHttp().getRequest<Request>();

    // Without a decorator an endpoint had no ceiling at all: a signed-in
    // client could pull the whole customer book as fast as the network
    // allowed. This is an abuse ceiling, not a quota — it sits far above what
    // the UI does, so ordinary use never meets it, and the per-route limits
    // on auth stay much tighter.
    const effective = options ?? DEFAULT_LIMIT;

    // Bucketed per client, not per path, so a scraper cannot sidestep it by
    // spreading requests across endpoints.
    const key = options
      ? `ratelimit:${request.method}:${request.path}:${request.ip}`
      : `ratelimit:global:${request.ip}`;

    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, effective.windowSeconds);
    }
    if (count > effective.limit) {
      throw new HttpException(
        'Too many requests — try again later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
