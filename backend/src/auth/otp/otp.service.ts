import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomInt } from 'crypto';
import { RedisService } from '../../redis/redis.service';
import { MailService } from '../../mail/mail.service';

const OTP_TTL_SECONDS = 10 * 60;
const MAX_ATTEMPTS = 5;

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly mail: MailService,
  ) {}

  /**
   * Issues a one-time code and emails it.
   *
   * The code is stored hashed with a TTL, and the send is awaited: if SMTP
   * fails, the stored code is discarded and the caller is told delivery
   * failed. Reporting success for a code the user will never receive is worse
   * than an error — they would sit waiting for a mail that is not coming.
   */
  async generate(
    purpose: string,
    identifier: string,
    locale: 'en' | 'ar' = 'en',
  ): Promise<void> {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const key = this.key(purpose, identifier);

    await this.redis.set(key, this.hash(code), 'EX', OTP_TTL_SECONDS);
    await this.redis.del(this.attemptsKey(purpose, identifier));

    if (!this.mail.isConfigured) {
      // No SMTP: the code is real and verifiable, but nothing was delivered.
      // Logged loudly at warn so a misconfigured environment is obvious, and
      // never presented to the user as a successful send.
      this.logger.warn(
        `[NO SMTP CONFIGURED] OTP for ${purpose}/${identifier}: ${code} ` +
          '— set MAIL_HOST to deliver these for real.',
      );
      return;
    }

    try {
      await this.mail.sendOtp({
        to: identifier,
        code,
        purpose: 'password-reset',
        locale,
        ttlMinutes: OTP_TTL_SECONDS / 60,
      });
      this.logger.log(`OTP sent for ${purpose}/${identifier}`);
    } catch (err) {
      await this.redis.del(key);
      this.logger.error(
        `OTP delivery failed for ${identifier}: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Could not send the verification code right now. Please try again shortly.',
      );
    }
  }

  /**
   * Verifies and consumes a code.
   *
   * Attempts are counted per identifier so a six-digit code cannot be brute
   * forced inside its ten-minute window: the route limiter caps requests per
   * IP, this caps guesses per account, and exhausting it burns the code.
   */
  async verify(
    purpose: string,
    identifier: string,
    code: string,
  ): Promise<boolean> {
    const key = this.key(purpose, identifier);
    const attemptsKey = this.attemptsKey(purpose, identifier);

    const stored = await this.redis.get(key);
    if (!stored) return false;

    const attempts = await this.redis.incr(attemptsKey);
    if (attempts === 1) await this.redis.expire(attemptsKey, OTP_TTL_SECONDS);
    if (attempts > MAX_ATTEMPTS) {
      await this.redis.del(key, attemptsKey);
      this.logger.warn(
        `OTP attempts exhausted for ${purpose}/${identifier} — code discarded`,
      );
      return false;
    }

    if (stored !== this.hash(code)) return false;

    await this.redis.del(key, attemptsKey); // one-time use
    return true;
  }

  private key(purpose: string, identifier: string) {
    return `otp:${purpose}:${identifier.toLowerCase()}`;
  }

  private attemptsKey(purpose: string, identifier: string) {
    return `otp-attempts:${purpose}:${identifier.toLowerCase()}`;
  }

  private hash(code: string) {
    return createHash('sha256').update(code).digest('hex');
  }
}
