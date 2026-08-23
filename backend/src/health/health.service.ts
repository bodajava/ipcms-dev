import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface HealthStatus {
  status: 'ok' | 'degraded';
  database: boolean;
  timestamp: string;
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async check(): Promise<HealthStatus> {
    const database = await this.checkDatabase();
    return {
      status: database ? 'ok' : 'degraded',
      database,
      timestamp: new Date().toISOString(),
    };
  }

  private async checkDatabase(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch (err) {
      this.reportUnhealthy('database', err);
      return false;
    }
  }

  /**
   * Says why, rather than only that.
   *
   * A health check that reports false with no reason is the hardest kind of
   * failure to chase: one output covers a wrong password, a closed firewall,
   * and a database that was merely asleep — indistinguishable without the
   * message in the log.
   */
  private reportUnhealthy(dependency: string, err: unknown) {
    this.logger.warn(
      `${dependency} health check failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}
