import { ServiceUnavailableException } from '@nestjs/common';
import { OtpService } from './otp.service';

/**
 * In-memory stand-in for the Redis calls OtpService makes. Real Redis is not
 * needed to prove the rules that matter here: one-time use, attempt limiting,
 * and that a failed send does not leave a usable code behind.
 */
class FakeRedis {
  store = new Map<string, string>();

  set(key: string, value: string) {
    this.store.set(key, value);
    return 'OK';
  }
  get(key: string) {
    return this.store.get(key) ?? null;
  }
  del(...keys: string[]) {
    let n = 0;
    for (const k of keys) if (this.store.delete(k)) n++;
    return n;
  }
  incr(key: string) {
    const next = Number(this.store.get(key) ?? 0) + 1;
    this.store.set(key, String(next));
    return next;
  }
  expire() {
    return 1;
  }
}

function build(mail: { isConfigured: boolean; sendOtp?: jest.Mock }) {
  const redis = new FakeRedis();
  const service = new OtpService(redis as never, mail as never);
  return { service, redis };
}

// Reads back the code the service generated, the way only a test can.
function issuedCode(sendOtp: jest.Mock): string {
  const call = sendOtp.mock.calls.at(-1) as [{ code: string }];
  return call[0].code;
}

describe('OtpService', () => {
  it('emails a six-digit code and accepts it once', async () => {
    const sendOtp = jest.fn().mockResolvedValue(undefined);
    const { service } = build({ isConfigured: true, sendOtp });

    await service.generate('password-reset', 'a@b.com');
    const code = issuedCode(sendOtp);

    expect(code).toMatch(/^\d{6}$/);
    await expect(
      service.verify('password-reset', 'a@b.com', code),
    ).resolves.toBe(true);
    // Consumed: the same code must not work twice.
    await expect(
      service.verify('password-reset', 'a@b.com', code),
    ).resolves.toBe(false);
  });

  it('is case-insensitive about the email it was issued for', async () => {
    const sendOtp = jest.fn().mockResolvedValue(undefined);
    const { service } = build({ isConfigured: true, sendOtp });

    await service.generate('password-reset', 'Person@Example.com');
    const code = issuedCode(sendOtp);

    await expect(
      service.verify('password-reset', 'person@example.com', code),
    ).resolves.toBe(true);
  });

  it('burns the code after five wrong guesses, so the real one stops working', async () => {
    const sendOtp = jest.fn().mockResolvedValue(undefined);
    const { service } = build({ isConfigured: true, sendOtp });

    await service.generate('password-reset', 'a@b.com');
    const code = issuedCode(sendOtp);

    for (let i = 0; i < 5; i++) {
      await expect(
        service.verify('password-reset', 'a@b.com', '000000'),
      ).resolves.toBe(false);
    }
    // Sixth attempt exhausts the allowance and discards the stored code.
    await expect(
      service.verify('password-reset', 'a@b.com', '000000'),
    ).resolves.toBe(false);
    await expect(
      service.verify('password-reset', 'a@b.com', code),
    ).resolves.toBe(false);
  });

  it('discards the code when delivery fails, rather than reporting success', async () => {
    const sendOtp = jest.fn().mockRejectedValue(new Error('smtp down'));
    const { service, redis } = build({ isConfigured: true, sendOtp });

    await expect(
      service.generate('password-reset', 'a@b.com'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    // Nothing verifiable is left behind for a code the user never received.
    expect(redis.store.size).toBe(0);
  });

  it('still stores a verifiable code when SMTP is not configured', async () => {
    const { service, redis } = build({ isConfigured: false });

    await service.generate('password-reset', 'a@b.com');
    expect(redis.store.size).toBe(1);
  });

  it('rejects a code for an identifier that was never issued one', async () => {
    const { service } = build({ isConfigured: false });
    await expect(
      service.verify('password-reset', 'nobody@b.com', '123456'),
    ).resolves.toBe(false);
  });
});
