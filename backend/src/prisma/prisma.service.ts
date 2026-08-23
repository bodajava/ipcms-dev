import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '../../generated/prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super({
      // Connection-string form so DATABASE_URL is the single source of
      // truth on every host (shared hosting's cPanel-generated MariaDB URL
      // included) — see prisma.config.ts for the same URL used by the CLI.
      adapter: new PrismaMariaDb(process.env.DATABASE_URL ?? ''),
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
