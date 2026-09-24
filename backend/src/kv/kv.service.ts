import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Redis replacement for rate limiting and OTP storage — see KeyValueEntry in
 * schema.prisma for why. Same shape as the ioredis calls it replaces
 * (set/get/del/incr/expire) so RateLimitGuard and OtpService needed no
 * change beyond the import.
 */
@Injectable()
export class KvService {
  constructor(private readonly prisma: PrismaService) {}

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await this.prisma.keyValueEntry.upsert({
      where: { key },
      create: { key, value, count: 0, expiresAt },
      update: { value, expiresAt },
    });
    this.maybeCleanup();
  }

  async get(key: string): Promise<string | null> {
    const row = await this.prisma.keyValueEntry.findUnique({
      where: { key },
    });
    if (!row || row.expiresAt < new Date()) return null;
    return row.value;
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.prisma.keyValueEntry.deleteMany({
      where: { key: { in: keys } },
    });
  }

  /**
   * Atomic increment-or-create, mirroring Redis INCR. A default one-hour
   * expiry covers the row until the caller's own expire() call (fired when
   * count === 1, same as the Redis version) sets the real window. If the
   * previous window already lapsed, the count resets to 1 instead of
   * accumulating forever — a plain row has no TTL-driven deletion to do
   * that for it.
   */
  async incr(key: string, ttlSeconds?: number): Promise<number> {
    // With a TTL the window is set in the same statement that starts it.
    // Leaving it to a follow-up expire() raced: two requests arriving
    // together could both read a count above 1, so neither set the window
    // and the one-hour default applied, which let a busy page trip the
    // global rate limit for an hour.
    const defaultExpiry = new Date(Date.now() + (ttlSeconds ?? 60 * 60) * 1000);
    await this.prisma.$executeRaw`
      INSERT INTO KeyValueEntry (\`key\`, value, count, expiresAt, createdAt)
      VALUES (${key}, '', 1, ${defaultExpiry}, NOW())
      ON DUPLICATE KEY UPDATE
        count = IF(expiresAt < NOW(), 1, count + 1),
        expiresAt = IF(expiresAt < NOW(), ${defaultExpiry}, expiresAt)
    `;
    const row = await this.prisma.keyValueEntry.findUniqueOrThrow({
      where: { key },
    });
    this.maybeCleanup();
    return row.count;
  }

  async expire(key: string, ttlSeconds: number): Promise<void> {
    await this.prisma.keyValueEntry.update({
      where: { key },
      data: { expiresAt: new Date(Date.now() + ttlSeconds * 1000) },
    });
  }

  // Opportunistic sweep instead of a cron job — nothing on shared hosting
  // can be relied on to run a scheduled task. ~1% of writes pay this cost so
  // expired rate-limit/OTP rows don't accumulate forever.
  private maybeCleanup(): void {
    if (Math.random() > 0.01) return;
    void this.prisma.keyValueEntry
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => undefined);
  }
}
