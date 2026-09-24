import 'dotenv/config';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client';
import { ensureChartOfAccounts } from '../src/finance/chart-of-accounts';
import { ensureLeaveTypes } from '../src/hr/leave-types';

/**
 * The pest and service catalogues, safe to run against a real database.
 *
 * Both seeds refuse to run in production, correctly — they create accounts on
 * a password printed in the README. But they are also the only place pest
 * types and service types have ever come from, and those are read-only in the
 * API: there is no endpoint and no screen that creates one. So a production
 * database had empty catalogues and no way to fill them, and an inspection
 * cannot be booked without a service type. The whole cycle stopped at step
 * three with nothing on screen explaining why.
 *
 * This carries no accounts, no passwords and no customer data — only the two
 * catalogues, which are the same for any pest control company. It upserts on
 * `code`, so running it twice changes nothing and it will not overwrite a name
 * someone has since edited in the database.
 *
 *   pnpm db:reference
 */
const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(process.env.DATABASE_URL ?? ''),
});

const PESTS: Array<[string, string, string, string]> = [
  ['PEST-RAT', 'Rodents', 'قوارض', 'Mammal'],
  ['PEST-CKR', 'Cockroaches', 'صراصير', 'Insect'],
  ['PEST-TRM', 'Termites', 'نمل أبيض', 'Insect'],
  ['PEST-ANT', 'Ants', 'نمل', 'Insect'],
  ['PEST-FLY', 'Flies', 'ذباب', 'Insect'],
  ['PEST-MOS', 'Mosquitoes', 'بعوض', 'Insect'],
  ['PEST-BED', 'Bed bugs', 'بق الفراش', 'Insect'],
];

const SERVICES: Array<[string, string, string, string]> = [
  ['SRV-GEN', 'General pest control', 'مكافحة آفات عامة', 'CHEMICAL_TREATMENT'],
  ['SRV-ROD', 'Rodent control programme', 'برنامج مكافحة القوارض', 'BAIT_AND_TRAPS'],
  ['SRV-TRM', 'Termite treatment', 'معالجة النمل الأبيض', 'CHEMICAL_TREATMENT'],
  ['SRV-FUM', 'Fumigation', 'تبخير', 'FUMIGATION'],
  ['SRV-PRF', 'Proofing and exclusion', 'إجراءات وقائية ومنع الدخول', 'PREVENTIVE_PROOFING'],
  ['SRV-MON', 'Monitoring programme', 'برنامج مراقبة', 'MONITORING'],
];

async function main() {
  let pestsAdded = 0;
  for (const [code, nameEn, nameAr, category] of PESTS) {
    // update:{} rather than the new values — an operator may have renamed one,
    // and a seed should not undo that on its next run.
    const before = await prisma.pestType.findUnique({ where: { code } });
    await prisma.pestType.upsert({
      where: { code },
      update: {},
      create: { code, nameEn, nameAr, category },
    });
    if (!before) pestsAdded++;
  }

  let servicesAdded = 0;
  for (const [code, nameEn, nameAr, kind] of SERVICES) {
    const before = await prisma.serviceType.findUnique({ where: { code } });
    await prisma.serviceType.upsert({
      where: { code },
      update: {},
      create: { code, nameEn, nameAr, kind: kind as never },
    });
    if (!before) servicesAdded++;
  }

  // Additive like the catalogues above: accounts an accountant renamed or
  // renumbered are matched by their system key and left alone.
  const chart = await ensureChartOfAccounts(prisma);
  // Same rule: a leave type HR has since edited is left as it is.
  const leaveTypes = await ensureLeaveTypes(prisma);

  console.log(`Ledger accounts: ${chart.created} added`);
  console.log(`Leave types:     ${leaveTypes.created} added`);
  console.log(
    `Pest types:    ${pestsAdded} added, ${PESTS.length - pestsAdded} already there`,
  );
  console.log(
    `Service types: ${servicesAdded} added, ${SERVICES.length - servicesAdded} already there`,
  );
  console.log(
    '\nYou can now book an inspection. Products, warehouses and staff are ' +
      'entered in the app — they are yours, not a catalogue.',
  );
}

main()
  .catch((err: Error) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
