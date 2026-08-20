import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, RoleName } from '../generated/prisma/client';

// Dev-only seed: the 8 roles from the operating manual, plus one admin
// account per role so every RBAC path can be exercised. Not for production —
// swap the seeded passwords before this ever touches a real deployment.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const SEED_PASSWORD = 'ChangeMe123!';

const roleSeeds: Array<{ name: RoleName; email: string; fullName: string }> = [
  { name: 'SENIOR_MANAGEMENT', email: 'admin@psases.dev', fullName: 'Senior Management (seed)' },
  { name: 'OPERATIONS_MANAGER', email: 'ops@psases.dev', fullName: 'Operations Manager (seed)' },
  { name: 'SALES', email: 'sales@psases.dev', fullName: 'Sales (seed)' },
  { name: 'SUPERVISOR', email: 'supervisor@psases.dev', fullName: 'Supervisor (seed)' },
  { name: 'TECHNICIAN', email: 'technician@psases.dev', fullName: 'Technician (seed)' },
  { name: 'WAREHOUSE', email: 'warehouse@psases.dev', fullName: 'Warehouse (seed)' },
  { name: 'FINANCE', email: 'finance@psases.dev', fullName: 'Finance (seed)' },
  { name: 'QUALITY_OFFICER', email: 'quality@psases.dev', fullName: 'Quality Officer (seed)' },
];

// Seeding a real deployment would create eight accounts on a password that is
// printed in the README. reset-dev-passwords.ts already refuses to run in
// production; there is no reason this should not.
if (process.env.NODE_ENV === 'production') {
  console.error(
    'Refusing to seed with NODE_ENV=production. These are development accounts.',
  );
  process.exit(1);
}

async function main() {
  const passwordHash = await bcrypt.hash(SEED_PASSWORD, 12);

  for (const seed of roleSeeds) {
    const role = await prisma.role.upsert({
      where: { name: seed.name },
      update: {},
      create: { name: seed.name },
    });

    await prisma.user.upsert({
      where: { email: seed.email },
      update: {},
      create: {
        email: seed.email,
        fullName: seed.fullName,
        passwordHash,
        roleId: role.id,
      },
    });
  }

  console.log(`Seeded ${roleSeeds.length} roles and users. Dev password for all: "${SEED_PASSWORD}"`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
