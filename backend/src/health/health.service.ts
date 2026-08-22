import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export interface HealthStatus {
  status: 'ok' | 'degraded';
  postgres: boolean;
  redis: boolean;
  timestamp: string;
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async check(): Promise<HealthStatus> {
    const [postgres, redis] = await Promise.all([
      this.checkPostgres(),
      this.checkRedis(),
    ]);
    return {
      status: postgres && redis ? 'ok' : 'degraded',
      postgres,
      redis,
      timestamp: new Date().toISOString(),
    };
  }

  private async checkPostgres(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch (err) {
      this.reportUnhealthy('postgres', err);
      return false;
    }
  }

  private async checkRedis(): Promise<boolean> {
    try {
      return (await this.redis.ping()) === 'PONG';
    } catch (err) {
      this.reportUnhealthy('redis', err);
      return false;
    }
  }

  /**
   * Says why, rather than only that.
   *
   * Both checks previously swallowed the error, and a health check that
   * reports false with no reason is the hardest kind of failure to chase:
   * one output covers a wrong password, a closed firewall, and a serverless
   * database that was merely asleep. That last one is not hypothetical here —
   * a suspended Neon compute makes the first query pay to wake it, so a cold
   * start reports degraded and the next request a second later reports ok.
   * Without the reason in the log those look identical to an outage.
   */
  private reportUnhealthy(dependency: string, err: unknown) {
    this.logger.warn(
      `${dependency} health check failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}
