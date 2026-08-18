import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomInt } from 'crypto';
import { RedisService } from '../../redis/redis.service';

const OTP_TTL_SECONDS = 10 * 60;

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(private readonly redis: RedisService) {}

  async generate(purpose: string, identifier: string): Promise<string> {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.redis.set(this.key(purpose, identifier), this.hash(code), 'EX', OTP_TTL_SECONDS);
    this.deliver(purpose, identifier, code);
    return code;
  }

  async verify(purpose: string, identifier: string, code: string): Promise<boolean> {
    const key = this.key(purpose, identifier);
    const stored = await this.redis.get(key);
    if (!stored || stored !== this.hash(code)) return false;
    await this.redis.del(key); // one-time use
    return true;
  }

  // No SMS/email provider is configured for this project — this is a dev
  // stub, not a real delivery path. Wire a real provider before this ships;
  // do not mistake this log line for the feature being done.
  private deliver(purpose: string, identifier: string, code: string) {
    this.logger.warn(
      `[DEV STUB — no SMS/email provider configured] OTP for ${purpose}/${identifier}: ${code}`,
    );
  }

  private key(purpose: string, identifier: string) {
    return `otp:${purpose}:${identifier.toLowerCase()}`;
  }

  private hash(code: string) {
    return createHash('sha256').update(code).digest('hex');
  }
}
