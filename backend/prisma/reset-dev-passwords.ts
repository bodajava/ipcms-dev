import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Puts every seeded @psases.dev account back on the same dev password.
 *
 * Exercising the password-reset flow genuinely changes passwords, which then
 * leaves the seed accounts out of step with the README. This is the way back.
 *
 * Dev only: it refuses to touch anything that is not a seed account, and
 * refuses to run at all against NODE_ENV=production.
 */
const DEV_PASSWORD = 'ChangeMe123!';
const SEED_DOMAIN = '@psases.dev';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('reset-dev-passwords must never run against production');
  }

  const passwordHash = await bcrypt.hash(DEV_PASSWORD, 12);
  const { count } = await prisma.user.updateMany({
    where: { email: { endsWith: SEED_DOMAIN } },
    data: { passwordHash },
  });

  // Every existing session is invalidated: the passwords they were issued
  // against no longer exist.
  await prisma.refreshToken.updateMany({
    where: { revokedAt: null, user: { email: { endsWith: SEED_DOMAIN } } },
    data: { revokedAt: new Date() },
  });

  console.log(`Reset ${count} ${SEED_DOMAIN} accounts to "${DEV_PASSWORD}".`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
