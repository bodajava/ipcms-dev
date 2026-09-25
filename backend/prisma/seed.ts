import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient, RoleName } from '../generated/prisma/client';
import { ensureChartOfAccounts } from '../src/finance/chart-of-accounts';

// Dev-only seed: the 9 roles (the manual's 8 plus marketing), plus one
// account per role so every permission path can be exercised. Not for production —
// swap the seeded passwords before this ever touches a real deployment.
const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(process.env.DATABASE_URL ?? ''),
});

const SEED_PASSWORD = 'ChangeMe123!';

const roleSeeds: Array<{ name: RoleName; email: string; fullName: string }> = [
  { name: 'SENIOR_MANAGEMENT', email: 'admin@ipcms.dev', fullName: 'Senior Management (seed)' },
  { name: 'OPERATIONS_MANAGER', email: 'ops@ipcms.dev', fullName: 'Operations Manager (seed)' },
  { name: 'SALES', email: 'sales@ipcms.dev', fullName: 'Sales (seed)' },
  { name: 'SUPERVISOR', email: 'supervisor@ipcms.dev', fullName: 'Supervisor (seed)' },
  { name: 'TECHNICIAN', email: 'technician@ipcms.dev', fullName: 'Technician (seed)' },
  { name: 'WAREHOUSE', email: 'warehouse@ipcms.dev', fullName: 'Warehouse (seed)' },
  { name: 'FINANCE', email: 'finance@ipcms.dev', fullName: 'Finance (seed)' },
  { name: 'QUALITY_OFFICER', email: 'quality@ipcms.dev', fullName: 'Quality Officer (seed)' },
  { name: 'MARKETING', email: 'marketing@ipcms.dev', fullName: 'Marketing (seed)' },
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

  // The frontend sends any visitor to /setup until a CompanySettings row
  // exists (see SetupService.isConfigured). Seeding this too means a
  // developer who runs this script can log straight in with the accounts
  // below instead of being bounced to the wizard first.
  await prisma.companySettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton', nameAr: 'شركة تجريبية', nameEn: 'Dev Company' },
  });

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

  // The customer portal role. Its logins are issued from a customer's file
  // (seed-demo.ts links one to a demo customer), never as a bare account.
  await prisma.role.upsert({
    where: { name: 'CUSTOMER' },
    update: {},
    create: { name: 'CUSTOMER' },
  });

  // The default chart of accounts and main cash box, so invoices and
  // payments can post from the first request.
  await ensureChartOfAccounts(prisma);

  console.log(`Seeded ${roleSeeds.length} roles and users. Dev password for all: "${SEED_PASSWORD}"`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
