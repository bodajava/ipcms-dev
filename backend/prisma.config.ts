// Read by the Prisma CLI only — migrate, db, studio. The running application
// never uses this file: it connects through the driver adapter in
// PrismaService with DATABASE_URL.
//
// That separation is the point. On a serverless host DATABASE_URL has to be a
// *pooled* endpoint, because every container opens its own connections and an
// unpooled one runs out under any real concurrency. Migrations must not go
// through that pooler: a transaction-mode pooler does not keep one client on
// one backend, which is exactly what migrations need — they take an advisory
// lock and run DDL that has to stay on a single session. Pointed at the
// pooler, `migrate deploy` either hangs on the lock or half-applies.
//
// So the CLI prefers DIRECT_DATABASE_URL and falls back to DATABASE_URL, which
// is right for a plain single MariaDB — development, and shared hosting
// alike — where the two are the same host and only one variable is set.
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env["DIRECT_DATABASE_URL"] || process.env["DATABASE_URL"],
  },
});
