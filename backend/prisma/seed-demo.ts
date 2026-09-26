import 'dotenv/config';
import 'reflect-metadata';
import bcrypt from 'bcryptjs';
import { execFileSync } from 'node:child_process';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient, Prisma } from '../generated/prisma/client';
import { ensureChartOfAccounts } from '../src/finance/chart-of-accounts';
import { LedgerService } from '../src/finance/ledger.service';
import { TreasuryService } from '../src/finance/treasury';
import { JournalsService } from '../src/finance/journals';
import { PayablesService } from '../src/finance/payables';
import { ReferenceService } from '../src/common/reference.service';
import { ensureLeaveTypes } from '../src/hr/leave-types';
import { LeaveService } from '../src/hr/leave';
import { PayrollService } from '../src/hr/payroll';

// Demo data walking the manual's own cycle (§20): customers → sites →
// inspections → quotes → contracts → visits → work orders → materials →
// invoices. Dev only; safe to re-run (it clears the operational tables first,
// but never touches users/roles).
//
// It needs the roles and users from seed.ts to exist — stock movements,
// teams and assets are all attributed to someone. `prisma migrate reset`
// does not run that seed here, so this script runs it itself rather than
// failing a hundred lines later on an undefined user.
const prisma = new PrismaClient({
  adapter: new PrismaMariaDb(process.env.DATABASE_URL ?? ''),
});

const day = 86_400_000;
/** 6 October at midnight UTC, this year's or, once past, next year's. */
function nextArmedForcesDay() {
  const now = new Date();
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const thisYear = Date.UTC(now.getUTCFullYear(), 9, 6);
  return new Date(
    thisYear >= today ? thisYear : Date.UTC(now.getUTCFullYear() + 1, 9, 6),
  );
}

const daysFromNow = (n: number) => new Date(Date.now() + n * day);

type SeededUser = Awaited<
  ReturnType<typeof prisma.user.findMany<{ include: { role: true } }>>
>[number];

// Runs the base seed once if the users are not there yet, so a fresh
// `prisma migrate reset` followed by this script is all it takes.
async function ensureUsers(): Promise<SeededUser[]> {
  const existing = await prisma.user.findMany({ include: { role: true } });
  if (existing.length > 0) return existing;

  console.log('No users found — running prisma/seed.ts first…');
  execFileSync('npx', ['tsx', 'prisma/seed.ts'], { stdio: 'inherit' });
  return prisma.user.findMany({ include: { role: true } });
}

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
  console.log('Clearing operational tables…');
  // The ledger first: journal lines point at customers, suppliers, projects
  // and branches. The chart of accounts and the cash/bank accounts stay.
  await prisma.journalLine.deleteMany();
  await prisma.journalEntry.deleteMany();
  await prisma.documentSequence.deleteMany();
  await prisma.supplierPaymentAllocation.deleteMany();
  await prisma.supplierPayment.deleteMany();
  await prisma.supplierBillLine.deleteMany();
  await prisma.supplierBill.deleteMany();
  await prisma.expense.deleteMany();
  // HR: payroll after the expenses that point at it; leave before the
  // register rows it wrote are unlinked; profiles before departments.
  await prisma.payslipLine.deleteMany();
  await prisma.payslip.deleteMany();
  await prisma.payrollRun.deleteMany();
  await prisma.attendance.deleteMany({
    where: { leaveRequestId: { not: null } },
  });
  await prisma.leaveRequest.deleteMany();
  await prisma.leaveBalance.deleteMany();
  await prisma.payComponent.deleteMany();
  await prisma.employeeProfile.deleteMany();
  await prisma.department.deleteMany();
  await prisma.publicHoliday.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.invoiceLine.deleteMany();
  await prisma.invoice.deleteMany();
  await prisma.treatmentPlanItem.deleteMany();
  await prisma.treatmentPlan.deleteMany();
  await prisma.staffCredential.deleteMany();
  await prisma.signature.deleteMany();
  // QA: actions → non-conformances → audit answers → audits, before the
  // checklists, work orders, complaints and incidents they point at.
  await prisma.correctiveAction.deleteMany();
  await prisma.nonConformance.deleteMany();
  await prisma.qualityAuditAnswer.deleteMany();
  await prisma.qualityAudit.deleteMany();
  await prisma.workOrderChecklistAnswer.deleteMany();
  await prisma.checklistItem.deleteMany();
  await prisma.checklistTemplate.deleteMany();
  await prisma.safetyIncident.deleteMany();
  await prisma.workOrderMaterial.deleteMany();
  // Calendar events point at users, teams, branches and sites.
  await prisma.calendarEvent.deleteMany();
  // Device readings point at work orders; devices at sites and areas.
  await prisma.deviceReading.deleteMany();
  await prisma.monitoringDevice.deleteMany();
  await prisma.workOrder.deleteMany();
  await prisma.visit.deleteMany();
  await prisma.contractService.deleteMany();
  await prisma.contract.deleteMany();
  await prisma.quoteLine.deleteMany();
  await prisma.quote.deleteMany();
  // Marketing: activities and leads point at campaigns and customers.
  await prisma.marketingActivity.deleteMany();
  await prisma.lead.deleteMany();
  await prisma.marketingAd.deleteMany();
  await prisma.marketingTarget.deleteMany();
  await prisma.marketingCampaign.deleteMany();
  await prisma.inspectionFinding.deleteMany();
  await prisma.inspection.deleteMany();
  await prisma.complaint.deleteMany();
  // Purchase orders point at products and warehouses, so they go first;
  // without this a database the e2e suite has written to cannot be re-seeded.
  await prisma.purchaseReceiptLine.deleteMany();
  await prisma.purchaseReceipt.deleteMany();
  await prisma.purchaseOrderLine.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.purchaseRequisitionLine.deleteMany();
  await prisma.purchaseRequisition.deleteMany();
  await prisma.stockMovement.deleteMany();
  // Alerts and their notifications point at batches, products and
  // warehouses (they would cascade, but the order is spelled out here).
  await prisma.notification.deleteMany();
  await prisma.stockAlert.deleteMany();
  await prisma.productWarehouseLevel.deleteMany();
  await prisma.productBatch.deleteMany();
  await prisma.product.deleteMany();
  await prisma.warehouse.deleteMany();
  await prisma.asset.deleteMany();
  await prisma.project.deleteMany();
  await prisma.siteArea.deleteMany();
  await prisma.site.deleteMany();
  await prisma.customerContact.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.teamMember.deleteMany();
  await prisma.team.deleteMany();
  await prisma.serviceType.deleteMany();
  await prisma.pestType.deleteMany();

  const users = await ensureUsers();
  // Throwing here names the missing role. The previous `!` assertion only
  // silenced TypeScript, so an absent user surfaced much later as
  // "Cannot read properties of undefined (reading 'id')".
  const byRole = (name: string) => {
    const user = users.find((u) => u.role.name === name);
    if (!user) {
      throw new Error(
        `No ${name} user exists. Run \`pnpm prisma db seed\` to create the roles and users first.`,
      );
    }
    return user;
  };
  const technician = byRole('TECHNICIAN');
  const supervisor = byRole('SUPERVISOR');
  const warehouseUser = byRole('WAREHOUSE');

  console.log('Pest and service catalogues…');
  // One at a time: parallel inserts into a table that was just emptied take
  // InnoDB gap locks against each other and deadlock on a re-run.
  const serial = async <T>(jobs: (() => Promise<T>)[]) => {
    const out: T[] = [];
    for (const job of jobs) out.push(await job());
    return out;
  };
  const pests = await serial(
    [
      ['PEST-RAT', 'Rodents', 'قوارض', 'Mammal'],
      ['PEST-CKR', 'Cockroaches', 'صراصير', 'Insect'],
      ['PEST-TRM', 'Termites', 'نمل أبيض', 'Insect'],
      ['PEST-ANT', 'Ants', 'نمل', 'Insect'],
      ['PEST-FLY', 'Flies', 'ذباب', 'Insect'],
      ['PEST-MOS', 'Mosquitoes', 'بعوض', 'Insect'],
      ['PEST-BED', 'Bed bugs', 'بق الفراش', 'Insect'],
    ].map(
      ([code, nameEn, nameAr, category]) =>
        () =>
          prisma.pestType.create({ data: { code, nameEn, nameAr, category } }),
    ),
  );

  const services = await serial(
    [
      [
        'SRV-GEN',
        'General pest control',
        'مكافحة آفات عامة',
        'CHEMICAL_TREATMENT',
      ],
      [
        'SRV-ROD',
        'Rodent control programme',
        'برنامج مكافحة القوارض',
        'BAIT_AND_TRAPS',
      ],
      [
        'SRV-TRM',
        'Termite treatment',
        'معالجة النمل الأبيض',
        'CHEMICAL_TREATMENT',
      ],
      ['SRV-FUM', 'Fumigation', 'تبخير', 'FUMIGATION'],
      [
        'SRV-PRF',
        'Proofing and exclusion',
        'إجراءات وقائية ومنع الدخول',
        'PREVENTIVE_PROOFING',
      ],
      ['SRV-MON', 'Monitoring programme', 'برنامج مراقبة', 'MONITORING'],
    ].map(
      ([code, nameEn, nameAr, kind]) =>
        () =>
          prisma.serviceType.create({
            data: { code, nameEn, nameAr, kind: kind as never },
          }),
    ),
  );

  console.log('Warehouses, products and stock…');
  const mainWarehouse = await prisma.warehouse.create({
    data: { code: 'WH-MAIN', name: 'Main warehouse', kind: 'MAIN' },
  });
  const vanStore = await prisma.warehouse.create({
    data: { code: 'WH-VAN1', name: 'Van 1', kind: 'VEHICLE' },
  });

  const productSpecs = [
    [
      'PRD-DELTA',
      'Deltamethrin 2.5% EC',
      'دلتامثرين 2.5%',
      'PESTICIDE',
      'LITRE',
      'Deltamethrin',
      'REG-2451',
      20,
    ],
    [
      'PRD-BROMA',
      'Bromadiolone bait blocks',
      'طعم بروماديولون',
      'BAIT',
      'KILOGRAM',
      'Bromadiolone',
      'REG-1180',
      15,
    ],
    [
      'PRD-FIPRO',
      'Fipronil gel',
      'جل فيبرونيل',
      'PESTICIDE',
      'GRAM',
      'Fipronil',
      'REG-3302',
      500,
    ],
    [
      'PRD-IMIDA',
      'Imidacloprid SC',
      'إيميداكلوبرايد',
      'PESTICIDE',
      'LITRE',
      'Imidacloprid',
      'REG-2907',
      10,
    ],
    ['PRD-TRAP', 'Glue traps', 'مصائد لاصقة', 'TRAP', 'PIECE', null, null, 100],
    [
      'PRD-MASK',
      'Respirator masks',
      'أقنعة تنفس',
      'PPE',
      'PIECE',
      null,
      null,
      30,
    ],
  ] as const;

  const products: Awaited<ReturnType<typeof prisma.product.create>>[] = [];
  for (const [
    code,
    nameEn,
    nameAr,
    kind,
    unit,
    ai,
    reg,
    reorder,
  ] of productSpecs) {
    products.push(
      await prisma.product.create({
        data: {
          code,
          nameEn,
          nameAr,
          kind: kind as never,
          unit: unit as never,
          activeIngredient: ai,
          registrationNo: reg,
          supplier: 'Delta AgriChem',
          reorderLevel: new Prisma.Decimal(reorder),
        },
      }),
    );
  }

  // Deliberately varied: one batch below reorder level, one expiring soon —
  // so the dashboard alerts have something true to report.
  const batchSpecs: Array<[number, string, number, number | null, string]> = [
    [0, 'DL-2601', 60, 400, mainWarehouse.id],
    [0, 'DL-2588', 8, 25, vanStore.id],
    [1, 'BR-2412', 45, 300, mainWarehouse.id],
    [2, 'FP-2650', 1200, 210, mainWarehouse.id],
    [3, 'IM-2477', 6, 40, mainWarehouse.id],
    [4, 'GT-2301', 240, null, mainWarehouse.id],
    [5, 'MK-2210', 18, null, mainWarehouse.id],
  ];

  for (const [
    productIdx,
    batchNo,
    qty,
    expiryDays,
    warehouseId,
  ] of batchSpecs) {
    const batch = await prisma.productBatch.create({
      data: {
        productId: products[productIdx].id,
        warehouseId,
        batchNo,
        quantity: new Prisma.Decimal(qty),
        expiryDate: expiryDays == null ? null : daysFromNow(expiryDays),
      },
    });
    await prisma.stockMovement.create({
      data: {
        batchId: batch.id,
        warehouseId,
        kind: 'RECEIPT',
        quantity: new Prisma.Decimal(qty),
        reference: 'PO-OPENING',
        performedById: warehouseUser.id,
      },
    });
  }

  // §11 per-warehouse levels: the van should always carry the everyday
  // products, whatever the main store holds. The first stock-alert sweep
  // (the bell's poll, or "Re-check now") raises what these catch.
  await prisma.productWarehouseLevel.createMany({
    data: [0, 1].map((idx) => ({
      productId: products[idx].id,
      warehouseId: vanStore.id,
      reorderLevel: new Prisma.Decimal(2),
      targetLevel: new Prisma.Decimal(6),
    })),
  });

  console.log('Teams and assets…');
  const team = await prisma.team.create({
    data: {
      name: 'Cairo field team A',
      members: {
        create: [{ userId: technician.id }, { userId: supervisor.id }],
      },
    },
  });

  await prisma.asset.createMany({
    data: [
      {
        code: 'AST-SPR1',
        name: 'Backpack sprayer 16L',
        kind: 'SPRAYER',
        status: 'ASSIGNED',
        assignedToId: technician.id,
        nextServiceAt: daysFromNow(45),
      },
      {
        code: 'AST-FOG1',
        name: 'Thermal fogger',
        kind: 'FOGGER',
        status: 'AVAILABLE',
        nextServiceAt: daysFromNow(12),
      },
      {
        code: 'AST-VAN1',
        name: 'Service van',
        kind: 'VEHICLE',
        status: 'ASSIGNED',
        plateNumber: 'ق ط ر 4821',
        assignedToId: technician.id,
        nextServiceAt: daysFromNow(20),
      },
    ],
  });

  console.log('Customers and sites…');
  const customerSpecs = [
    [
      'CUS-2026-000001',
      'Nile Towers Residence',
      'RESIDENTIAL',
      'Nile Towers — Building A',
      'Corniche El Nil, Maadi',
      'Cairo',
      4200,
    ],
    [
      'CUS-2026-000002',
      'Delta Foods Factory',
      'FOOD_SERVICE',
      'Delta Foods — Plant 2',
      '10th of Ramadan Industrial Zone',
      'Sharqia',
      12500,
    ],
    [
      'CUS-2026-000003',
      'Al Rehab Villas',
      'RESIDENTIAL',
      'Villa 14, Phase 3',
      'Al Rehab City',
      'Cairo',
      650,
    ],
    [
      'CUS-2026-000004',
      'Cairo Grand Museum',
      'GOVERNMENT',
      'East Wing',
      'Giza Plateau Road',
      'Giza',
      8800,
    ],
    [
      'CUS-2026-000005',
      'Sunrise Hotel',
      'HOSPITALITY',
      'Main building',
      'Sheraton Heliopolis',
      'Cairo',
      5600,
    ],
  ] as const;

  const customers = [] as Array<
    Awaited<ReturnType<typeof prisma.customer.create>> & {
      sites: Awaited<ReturnType<typeof prisma.site.create>>[];
    }
  >;
  for (const [
    code,
    name,
    type,
    siteName,
    address,
    city,
    area,
  ] of customerSpecs) {
    const customer = await prisma.customer.create({
      data: {
        code,
        name,
        type: type as never,
        contacts: {
          create: {
            name: 'Facility manager',
            phone: '0100' + Math.floor(1000000 + Math.random() * 8999999),
            isPrimary: true,
          },
        },
        sites: {
          create: {
            name: siteName,
            address,
            city,
            areaSqm: new Prisma.Decimal(area),
          },
        },
      },
      include: { sites: true },
    });
    customers.push(customer);
  }

  // Two operating branches, so the branch filters (reports, finance, the
  // calendar) have something to filter. Only the sites are placed in them:
  // people, teams and warehouses stay company-wide, so no demo account's
  // view is narrowed to one branch. Upserted, because branches outlive a
  // re-seed.
  const [cairoBranch, sharqiaBranch] = await Promise.all([
    prisma.branch.upsert({
      where: { code: 'BR-CAI' },
      update: {},
      create: {
        code: 'BR-CAI',
        nameAr: 'فرع القاهرة الكبرى',
        nameEn: 'Greater Cairo branch',
        city: 'Cairo',
      },
    }),
    prisma.branch.upsert({
      where: { code: 'BR-SHQ' },
      update: {},
      create: {
        code: 'BR-SHQ',
        nameAr: 'فرع الشرقية',
        nameEn: 'Sharqia branch',
        city: 'Sharqia',
      },
    }),
  ]);
  for (const customer of customers) {
    for (const site of customer.sites) {
      const branchId =
        site.city === 'Sharqia' ? sharqiaBranch.id : cairoBranch.id;
      await prisma.site.update({ where: { id: site.id }, data: { branchId } });
      site.branchId = branchId;
    }
  }

  // Give the factory a real area tree, since that's the site the inspection
  // findings hang off.
  const factorySite = customers[1].sites[0];
  const building = await prisma.siteArea.create({
    data: { siteId: factorySite.id, kind: 'BUILDING', name: 'Production hall' },
  });
  const storeZone = await prisma.siteArea.create({
    data: {
      siteId: factorySite.id,
      parentId: building.id,
      kind: 'ZONE',
      name: 'Raw material store',
    },
  });
  await prisma.siteArea.create({
    data: {
      siteId: factorySite.id,
      parentId: building.id,
      kind: 'ZONE',
      name: 'Packing line',
    },
  });

  console.log('Inspections with findings…');
  const inspection = await prisma.inspection.create({
    data: {
      reference: 'INS-2026-000001',
      customerId: customers[1].id,
      siteId: factorySite.id,
      inspectorId: supervisor.id,
      status: 'COMPLETED',
      scheduledAt: daysFromNow(-12),
      completedAt: daysFromNow(-12),
      overallSeverity: 'HIGH',
      contributingFactors:
        'Open drainage near the raw material store; gaps under two loading-bay doors; food debris behind the packing line.',
      recommendations:
        'Proof the loading-bay doors, schedule monthly rodent baiting, and improve nightly cleaning behind the packing line.',
      findings: {
        create: [
          {
            pestTypeId: pests[0].id,
            areaId: storeZone.id,
            severity: 'HIGH',
            evidence: 'Droppings and gnaw marks on sacks',
            locationNote: 'North wall, behind pallets',
          },
          {
            pestTypeId: pests[1].id,
            areaId: building.id,
            severity: 'MEDIUM',
            evidence: 'Live sightings at night',
            locationNote: 'Drain covers',
          },
        ],
      },
    },
  });

  await prisma.inspection.create({
    data: {
      reference: 'INS-2026-000002',
      customerId: customers[3].id,
      siteId: customers[3].sites[0].id,
      status: 'SCHEDULED',
      scheduledAt: daysFromNow(2),
    },
  });
  await prisma.inspection.create({
    data: {
      reference: 'INS-2026-000003',
      customerId: customers[4].id,
      siteId: customers[4].sites[0].id,
      status: 'SCHEDULED',
      scheduledAt: daysFromNow(4),
    },
  });

  console.log('Quote → contract…');
  const quoteSubtotal = new Prisma.Decimal(48000);
  const quoteTax = quoteSubtotal.mul(14).div(100);
  const quote = await prisma.quote.create({
    data: {
      reference: 'QT-2026-000001',
      customerId: customers[1].id,
      siteId: factorySite.id,
      inspectionId: inspection.id,
      status: 'ACCEPTED',
      title: 'Integrated pest management programme — production site',
      terms:
        'Prices valid for the stated period.\nPayment within 30 days of each monthly invoice.\nAny additional treatment outside the programme is quoted separately.',
      createdById: byRole('SALES').id,
      // Issued when its timeline says it was created, not when the seed ran.
      createdAt: daysFromNow(-16),
      sentAt: daysFromNow(-14),
      acceptedAt: daysFromNow(-10),
      taxRate: new Prisma.Decimal(14),
      subtotal: quoteSubtotal,
      taxTotal: quoteTax,
      total: quoteSubtotal.add(quoteTax),
      validUntil: daysFromNow(20),
      lines: {
        create: [
          {
            serviceTypeId: services[1].id,
            sortOrder: 0,
            description: 'Monthly rodent baiting programme',
            quantity: new Prisma.Decimal(12),
            unitPrice: new Prisma.Decimal(2500),
            lineTotal: new Prisma.Decimal(30000),
          },
          {
            serviceTypeId: services[0].id,
            sortOrder: 1,
            description: 'Quarterly general treatment',
            quantity: new Prisma.Decimal(4),
            unitPrice: new Prisma.Decimal(3000),
            lineTotal: new Prisma.Decimal(12000),
          },
          {
            serviceTypeId: services[4].id,
            sortOrder: 2,
            description: 'Loading-bay door proofing',
            quantity: new Prisma.Decimal(2),
            unitPrice: new Prisma.Decimal(3000),
            lineTotal: new Prisma.Decimal(6000),
          },
        ],
      },
    },
  });

  const contract = await prisma.contract.create({
    data: {
      reference: 'CTR-2026-000001',
      customerId: customers[1].id,
      siteId: factorySite.id,
      quoteId: quote.id,
      status: 'ACTIVE',
      frequency: 'MONTHLY',
      startDate: daysFromNow(-10),
      endDate: daysFromNow(355),
      visitsPerPeriod: 1,
      value: quote.total,
      // Accepting a quote copies its terms onto the contract (quotes.service).
      terms: quote.terms,
      scope:
        'Monthly rodent baiting plus quarterly general treatment across the production hall and stores.',
      services: {
        create: [
          { serviceTypeId: services[1].id },
          { serviceTypeId: services[0].id },
        ],
      },
    },
  });

  // The accepted quote's timeline, and three more quotes so the list, its
  // filters and the stats strip have something to show (§6).
  const salesUser = byRole('SALES');
  await prisma.quoteEvent.createMany({
    data: [
      {
        quoteId: quote.id,
        kind: 'CREATED',
        toStatus: 'DRAFT',
        actorId: salesUser.id,
        createdAt: daysFromNow(-16),
      },
      {
        quoteId: quote.id,
        kind: 'SENT',
        toStatus: 'SENT',
        actorId: salesUser.id,
        createdAt: daysFromNow(-14),
      },
      {
        quoteId: quote.id,
        kind: 'ACCEPTED',
        toStatus: 'ACCEPTED',
        actorId: salesUser.id,
        note: contract.reference,
        createdAt: daysFromNow(-10),
      },
    ],
  });
  const demoQuotes = [
    {
      reference: 'QT-2026-000002',
      customer: customers[3],
      status: 'SENT' as const,
      validUntil: daysFromNow(5),
      unitPrice: 1800,
      qty: 12,
      discountRate: 10,
      discountAmount: 0,
      sentAt: daysFromNow(-3),
      title: 'Monthly service — stores',
    },
    {
      reference: 'QT-2026-000003',
      customer: customers[4],
      status: 'DRAFT' as const,
      validUntil: daysFromNow(30),
      unitPrice: 4500,
      qty: 1,
      discountRate: 0,
      discountAmount: 500,
      sentAt: null,
      title: 'One-off disinfection',
    },
    {
      reference: 'QT-2026-000004',
      customer: customers[2],
      status: 'REJECTED' as const,
      validUntil: daysFromNow(-2),
      unitPrice: 2200,
      qty: 6,
      discountRate: 0,
      discountAmount: 0,
      sentAt: daysFromNow(-25),
      title: 'Bi-monthly programme',
    },
  ];
  for (const d of demoQuotes) {
    const gross = new Prisma.Decimal(d.unitPrice).mul(d.qty);
    const lineTotal = gross
      .mul(100 - d.discountRate)
      .div(100)
      .toDecimalPlaces(2);
    const subtotal = lineTotal.sub(d.discountAmount);
    const taxTotal = subtotal.mul(14).div(100).toDecimalPlaces(2);
    const q = await prisma.quote.create({
      data: {
        reference: d.reference,
        customerId: d.customer.id,
        siteId: d.customer.sites[0]?.id ?? null,
        status: d.status,
        title: d.title,
        validUntil: d.validUntil,
        taxRate: new Prisma.Decimal(14),
        discountAmount: new Prisma.Decimal(d.discountAmount),
        discountTotal: gross.sub(subtotal),
        subtotal,
        taxTotal,
        total: subtotal.add(taxTotal),
        createdById: salesUser.id,
        // The same day as its CREATED event below.
        createdAt: daysFromNow(-28),
        sentAt: d.sentAt,
        rejectedAt: d.status === 'REJECTED' ? daysFromNow(-5) : null,
        rejectedReason:
          d.status === 'REJECTED' ? 'Customer chose a cheaper bid' : null,
        lines: {
          create: [
            {
              sortOrder: 0,
              serviceTypeId: services[0].id,
              description: 'General pest control visit',
              quantity: new Prisma.Decimal(d.qty),
              unitPrice: new Prisma.Decimal(d.unitPrice),
              discountRate: new Prisma.Decimal(d.discountRate),
              lineTotal,
            },
          ],
        },
      },
    });
    await prisma.quoteEvent.createMany({
      data: [
        {
          quoteId: q.id,
          kind: 'CREATED',
          toStatus: 'DRAFT',
          actorId: salesUser.id,
          createdAt: daysFromNow(-28),
        },
        ...(d.sentAt
          ? [
              {
                quoteId: q.id,
                kind: 'SENT' as const,
                toStatus: 'SENT' as const,
                actorId: salesUser.id,
                createdAt: d.sentAt,
              },
            ]
          : []),
        ...(d.status === 'REJECTED'
          ? [
              {
                quoteId: q.id,
                kind: 'REJECTED' as const,
                toStatus: 'REJECTED' as const,
                actorId: salesUser.id,
                note: 'Customer chose a cheaper bid',
                createdAt: daysFromNow(-5),
              },
            ]
          : []),
      ],
    });
  }

  // A contract close to expiry, so the renewal alert has a real subject.
  await prisma.contract.create({
    data: {
      reference: 'CTR-2026-000002',
      customerId: customers[0].id,
      siteId: customers[0].sites[0].id,
      status: 'ACTIVE',
      frequency: 'QUARTERLY',
      startDate: daysFromNow(-350),
      endDate: daysFromNow(18),
      visitsPerPeriod: 1,
      value: new Prisma.Decimal(18000),
      scope: 'Quarterly general treatment for common areas.',
      services: { create: [{ serviceTypeId: services[0].id }] },
    },
  });

  console.log('Visits and work orders…');
  const visitPlan: Array<[number, number, string, string | null]> = [
    [-8, 0, 'COMPLETED', technician.id],
    [-3, 0, 'COMPLETED', technician.id],
    [-1, 0, 'SCHEDULED', technician.id], // deliberately overdue
    [0, 0, 'SCHEDULED', technician.id],
    [0, 3, 'SCHEDULED', technician.id],
    [1, 0, 'SCHEDULED', technician.id],
    [5, 0, 'SCHEDULED', null],
  ];

  let visitNo = 1;
  const completedVisits: Awaited<ReturnType<typeof prisma.visit.create>>[] = [];
  for (const [offsetDays, hourOffset, status, techId] of visitPlan) {
    const scheduled = daysFromNow(offsetDays);
    scheduled.setHours(9 + hourOffset, 0, 0, 0);
    const visit = await prisma.visit.create({
      data: {
        reference: `VST-2026-${String(visitNo++).padStart(6, '0')}`,
        contractId: contract.id,
        siteId: factorySite.id,
        serviceTypeId: services[1].id,
        teamId: team.id,
        technicianId: techId,
        kind: 'ROUTINE',
        status: status as never,
        scheduledAt: scheduled,
      },
    });
    if (status === 'COMPLETED') completedVisits.push(visit);
  }

  // One completed visit gets a full work order with material consumption,
  // drawn out of stock exactly as the API would do it.
  const deltaBatch = await prisma.productBatch.findFirst({
    where: { batchNo: 'DL-2601' },
  });
  const baitBatch = await prisma.productBatch.findFirst({
    where: { batchNo: 'BR-2412' },
  });

  for (const [idx, visit] of completedVisits.entries()) {
    const wo = await prisma.workOrder.create({
      data: {
        reference: `WO-2026-${String(idx + 1).padStart(6, '0')}`,
        visitId: visit.id,
        status: idx === 0 ? 'APPROVED' : 'AWAITING_REVIEW',
        startedAt: visit.scheduledAt,
        completedAt: new Date(visit.scheduledAt.getTime() + 2 * 3600_000),
        treatmentNotes:
          'Bait stations checked and replenished; gel applied along drain runs.',
        postServiceAdvice:
          'Keep the loading-bay doors closed outside delivery hours.',
        reviewedById: idx === 0 ? supervisor.id : null,
        reviewedAt:
          idx === 0
            ? new Date(visit.scheduledAt.getTime() + 3 * 3600_000)
            : null,
        photoUrls: [],
      },
    });

    // The dosage note belongs to the product: a concentrate is diluted, bait
    // blocks are placed. One note for both read as "2 kg of bait blocks at
    // 25 ml/L", which is not a thing.
    const materials = [
      [deltaBatch, 1.5, '25 ml/L, applied as a coarse spray'],
      [baitBatch, 2, '2 blocks per station, 8 stations'],
    ] as const;

    for (const [batch, qty, dosageNote] of materials) {
      if (!batch) continue;
      const quantity = new Prisma.Decimal(qty);
      await prisma.workOrderMaterial.create({
        data: { workOrderId: wo.id, batchId: batch.id, quantity, dosageNote },
      });
      await prisma.productBatch.update({
        where: { id: batch.id },
        data: { quantity: { decrement: quantity } },
      });
      await prisma.stockMovement.create({
        data: {
          batchId: batch.id,
          warehouseId: batch.warehouseId,
          kind: 'ISSUE',
          quantity: quantity.negated(),
          reference: wo.reference,
          performedById: technician.id,
        },
      });
    }
  }

  console.log('Monitoring devices…');
  // The plan's "8 bait stations on the perimeter", plus the light traps and
  // glue boards an audit expects inside. The factory gets map coordinates
  // (10th of Ramadan City) and the perimeter stations a ring around it.
  const factoryCentre = { latitude: 30.2962, longitude: 31.7418 };
  await prisma.site.update({
    where: { id: factorySite.id },
    data: factoryCentre,
  });
  const perimeter = Array.from({ length: 8 }, (_, i) => {
    const angle = (i / 8) * 2 * Math.PI;
    return {
      siteId: factorySite.id,
      code: `RBS-${String(i + 1).padStart(3, '0')}`,
      type: 'RODENT_BAIT_STATION' as const,
      placement: 'PERIMETER' as const,
      locationNote: 'Fence line',
      latitude: factoryCentre.latitude + 0.0011 * Math.sin(angle),
      longitude: factoryCentre.longitude + 0.0014 * Math.cos(angle),
      locationAccuracyM: 6,
      locatedAt: daysFromNow(-60),
      installedAt: daysFromNow(-60),
    };
  });
  const lightTraps = Array.from({ length: 4 }, (_, i) => ({
    siteId: factorySite.id,
    areaId: building.id,
    code: `ILT-${String(i + 1).padStart(3, '0')}`,
    type: 'INSECT_LIGHT_TRAP' as const,
    placement: 'INTERNAL' as const,
    locationNote: i < 2 ? 'Above the loading-bay doors' : 'Packing line wall',
    installedAt: daysFromNow(-60),
    // Two are pinned (indoor GPS is rough); two only have their zone.
    ...(i < 2
      ? {
          latitude: factoryCentre.latitude + 0.0002 * (i + 1),
          longitude: factoryCentre.longitude - 0.0003,
          locationAccuracyM: 22,
          locatedAt: daysFromNow(-60),
        }
      : {}),
  }));
  const glueBoards = Array.from({ length: 6 }, (_, i) => ({
    siteId: factorySite.id,
    areaId: storeZone.id,
    code: `GLB-${String(i + 1).padStart(3, '0')}`,
    type: 'GLUE_BOARD' as const,
    placement: 'INTERNAL' as const,
    locationNote: `Rack ${i + 1}`,
    installedAt: daysFromNow(-60),
  }));
  await prisma.monitoringDevice.createMany({
    data: [...perimeter, ...lightTraps, ...glueBoards],
  });
  const devices = await prisma.monitoringDevice.findMany({
    where: { siteId: factorySite.id },
    orderBy: { code: 'asc' },
  });
  const factoryOrders = await prisma.workOrder.findMany({
    where: { visit: { siteId: factorySite.id } },
    include: { visit: true },
    orderBy: { visit: { scheduledAt: 'asc' } },
  });
  // Mostly "checked, no activity", which is what most rounds look like, with
  // a few findings that match the complaint in the raw material store.
  for (const [n, wo] of factoryOrders.entries()) {
    const at = new Date(wo.visit.scheduledAt.getTime() + 30 * 60_000);
    for (const device of devices) {
      const late = n === factoryOrders.length - 1;
      const bait = device.type === 'RODENT_BAIT_STATION';
      const hit =
        (late && (device.code === 'RBS-003' || device.code === 'GLB-002')) ||
        (!late && device.code === 'ILT-001');
      const missing = late && device.code === 'RBS-006';
      await prisma.deviceReading.create({
        data: {
          workOrderId: wo.id,
          deviceId: device.id,
          condition: missing ? 'MISSING' : 'OK',
          activity: missing ? null : hit ? (bait ? 'MEDIUM' : 'LOW') : null,
          pestTypeId:
            hit && !missing
              ? device.type === 'INSECT_LIGHT_TRAP'
                ? pests[4].id
                : pests[0].id
              : null,
          catchCount: bait || missing ? null : hit ? 3 : 0,
          baitConsumedPct: bait && !missing ? (hit ? 75 : 25) : null,
          baitReplaced: bait && hit,
          deviceReplaced: missing,
          notes: missing ? 'Station gone; replaced with a new one' : null,
          recordedById: technician.id,
          recordedAt: at,
        },
      });
    }
  }
  for (const device of devices) {
    const latest = await prisma.deviceReading.findFirst({
      where: { deviceId: device.id },
      orderBy: { recordedAt: 'desc' },
    });
    if (latest)
      await prisma.monitoringDevice.update({
        where: { id: device.id },
        data: {
          lastReadingAt: latest.recordedAt,
          lastCondition: latest.condition,
          lastActivity: latest.activity,
        },
      });
  }

  console.log('Calendar events…');
  // What the calendar holds of its own: meetings, training, tasks and
  // holidays. Visits, leave and renewals are read from their own tables.
  const at = (days: number, hour: number, minute = 0) => {
    const d = daysFromNow(days);
    d.setHours(hour, minute, 0, 0);
    return d;
  };
  const utcDay = (days: number) => {
    const d = daysFromNow(days);
    return new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
    );
  };
  await prisma.calendarEvent.createMany({
    data: [
      {
        kind: 'MEETING',
        title: 'Weekly team briefing',
        description: 'Route plan for the week, open complaints, stock.',
        location: 'Head office',
        startsAt: at(1, 8),
        endsAt: at(1, 8, 45),
        teamId: team.id,
        createdById: supervisor.id,
      },
      {
        kind: 'TRAINING',
        title: 'Safe handling of rodenticides',
        location: 'Training room',
        startsAt: at(3, 10),
        endsAt: at(3, 13),
        assigneeId: technician.id,
        createdById: supervisor.id,
      },
      {
        kind: 'TASK',
        title: 'Replace the light-trap tubes at Plant 2',
        startsAt: at(2, 12),
        endsAt: at(2, 12, 30),
        assigneeId: technician.id,
        siteId: factorySite.id,
        createdById: supervisor.id,
      },
      {
        // The same day as HR's public holiday of that name (6 October, the
        // next one to come), so the calendar and the leave rules agree.
        kind: 'HOLIDAY',
        title: 'Armed Forces Day',
        allDay: true,
        startsAt: nextArmedForcesDay(),
        endsAt: nextArmedForcesDay(),
        createdById: supervisor.id,
      },
    ],
  });

  console.log('Complaints…');
  await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-000001',
      customerId: customers[1].id,
      siteId: factorySite.id,
      status: 'INVESTIGATING',
      severity: 'HIGH',
      subject: 'Rodent sighting after treatment',
      description:
        'Night shift reported a sighting in the raw material store three days after the last visit.',
      assignedToId: supervisor.id,
    },
  });
  await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-000002',
      customerId: customers[0].id,
      status: 'OPEN',
      severity: 'MEDIUM',
      subject: 'Technician arrived outside the agreed window',
      description:
        'Resident reports the team arrived two hours late without notice.',
    },
  });
  await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-000003',
      customerId: customers[4].id,
      status: 'CLOSED',
      severity: 'LOW',
      subject: 'Odour after treatment',
      description: 'Guests noticed a lingering smell in one corridor.',
      rootCause: 'Ventilation was not restarted after the treatment window.',
      correctiveAction:
        'Added a ventilation-restart step to the hospitality checklist.',
      // createdAt has to be set too: it defaults to now(), which would leave
      // this complaint resolved five days before it was raised.
      createdAt: daysFromNow(-12),
      resolvedAt: daysFromNow(-5),
    },
  });

  console.log('Checklists and safety…');
  // Two checklists rather than one: what a supervisor checks after a food
  // premises treatment is not what they check after a rodent programme.
  await prisma.checklistTemplate.create({
    data: {
      code: 'CHK-FOOD',
      nameEn: 'Food premises service check',
      nameAr: 'فحص خدمة المنشآت الغذائية',
      items: {
        create: [
          {
            order: 1,
            promptEn: 'Food surfaces covered or cleared before treatment',
            promptAr: 'تغطية أو إخلاء أسطح الطعام قبل المعالجة',
            isCritical: true,
          },
          {
            order: 2,
            promptEn: 'Bait stations secured and labelled',
            promptAr: 'تأمين محطات الطعم ووضع بطاقات عليها',
            isCritical: true,
          },
          {
            order: 3,
            promptEn: 'Ventilation restarted after the treatment window',
            promptAr: 'إعادة تشغيل التهوية بعد فترة المعالجة',
          },
          {
            order: 4,
            promptEn: 'Customer briefed on re-entry time',
            promptAr: 'إبلاغ العميل بموعد العودة للمكان',
            isCritical: true,
          },
          {
            order: 5,
            promptEn: 'Empty containers removed from site',
            promptAr: 'إخراج العبوات الفارغة من الموقع',
          },
        ],
      },
    },
  });

  await prisma.checklistTemplate.create({
    data: {
      code: 'CHK-RODENT',
      nameEn: 'Rodent programme check',
      nameAr: 'فحص برنامج مكافحة القوارض',
      items: {
        create: [
          {
            order: 1,
            promptEn: 'All stations on the plan located and inspected',
            promptAr: 'الوصول لكل المحطات في الخطة وفحصها',
            isCritical: true,
          },
          {
            order: 2,
            promptEn: 'Consumption recorded per station',
            promptAr: 'تسجيل الاستهلاك لكل محطة',
          },
          {
            order: 3,
            promptEn: 'Entry points noted and reported to the customer',
            promptAr: 'رصد نقاط الدخول وإبلاغ العميل',
          },
          {
            order: 4,
            promptEn: 'Dead rodents removed and disposed of',
            promptAr: 'إزالة القوارض النافقة والتخلص منها',
            isCritical: true,
          },
        ],
      },
    },
  });

  await prisma.safetyIncident.create({
    data: {
      reference: 'INC-2026-000001',
      kind: 'SPILL',
      severity: 'MEDIUM',
      status: 'CLOSED',
      occurredAt: daysFromNow(-20),
      location: 'Main warehouse, decanting bench',
      description:
        'Around 200ml of concentrate spilled while decanting into a service container.',
      rootCause:
        'Decanting was done without the funnel, which was in the other van.',
      correctiveAction:
        'A funnel is now part of the standing van kit and is checked at load-out.',
      closedAt: daysFromNow(-16),
      reportedById: warehouseUser.id,
      involvesId: technician.id,
      createdAt: daysFromNow(-20),
    },
  });

  await prisma.safetyIncident.create({
    data: {
      reference: 'INC-2026-000002',
      kind: 'NEAR_MISS',
      severity: 'LOW',
      status: 'OPEN',
      occurredAt: daysFromNow(-3),
      location: 'Delta Foods — Plant 2, loading bay',
      description:
        'Forklift crossed the treatment area while it was still cordoned off. Nobody was hurt.',
      reportedById: technician.id,
      createdAt: daysFromNow(-3),
    },
  });

  console.log('Staff credentials and custody…');
  // A licensed trade: one licence deliberately lapses soon, so the expiry
  // view has something real to show.
  await prisma.staffCredential.createMany({
    data: [
      {
        userId: technician.id,
        kind: 'LICENCE',
        name: 'Pesticide handling licence',
        issuer: 'Ministry of Agriculture',
        issuedOn: daysFromNow(-700),
        expiresOn: daysFromNow(35),
        reference: 'PHL-2024-8841',
      },
      {
        userId: technician.id,
        kind: 'TRAINING',
        name: 'Integrated pest management, level 2',
        issuer: 'In-house',
        issuedOn: daysFromNow(-210),
      },
      {
        userId: supervisor.id,
        kind: 'CERTIFICATE',
        name: 'Food safety awareness',
        issuer: 'Egyptian Food Safety Authority',
        issuedOn: daysFromNow(-400),
        expiresOn: daysFromNow(330),
      },
      {
        userId: warehouseUser.id,
        kind: 'TRAINING',
        name: 'Chemical storage and spill response',
        issuer: 'In-house',
        issuedOn: daysFromNow(-120),
        expiresOn: daysFromNow(-10),
      },
    ],
  });

  // Stock booked out to a technician, so custody has something to report.
  const custodyBatch = await prisma.productBatch.findFirst({
    where: { batchNo: 'DL-2588' },
  });
  if (custodyBatch) {
    // The balance moves with the ledger, as the API does it; the ledger
    // drift check (stock alerts) would flag it otherwise.
    await prisma.productBatch.update({
      where: { id: custodyBatch.id },
      data: { quantity: { decrement: 3 } },
    });
    await prisma.stockMovement.create({
      data: {
        batchId: custodyBatch.id,
        warehouseId: custodyBatch.warehouseId,
        kind: 'ISSUE',
        quantity: new Prisma.Decimal(-3),
        notes: 'Loaded to van for the week',
        performedById: warehouseUser.id,
        issuedToId: technician.id,
      },
    });
  }

  console.log('Costs and treatment plan…');
  // Standard costs so job costing has something to work with. Roughly the
  // Egyptian trade prices these products go for; they are demo figures.
  const costs: Record<string, number> = {
    'PRD-DELTA': 420,
    'PRD-BROMA': 260,
    'PRD-FIPRO': 0.9,
    'PRD-IMIDA': 510,
    'PRD-TRAP': 12,
    'PRD-MASK': 35,
  };
  // §10 العبوة: what one container holds, in the product's own unit.
  const packs: Record<string, [number, string]> = {
    'PRD-DELTA': [1, '1 L bottle'],
    'PRD-BROMA': [5, '5 kg pail'],
    'PRD-FIPRO': [30, '30 g syringe'],
    'PRD-IMIDA': [1, '1 L bottle'],
    'PRD-TRAP': [12, 'Box of 12'],
    'PRD-MASK': [10, 'Box of 10'],
  };
  for (const [code, unitCost] of Object.entries(costs)) {
    const pack = packs[code];
    await prisma.product.updateMany({
      where: { code },
      data: {
        unitCost: new Prisma.Decimal(unitCost),
        ...(pack
          ? { packSize: new Prisma.Decimal(pack[0]), packDescription: pack[1] }
          : {}),
      },
    });
  }
  await prisma.user.update({
    where: { id: technician.id },
    data: { hourlyRate: new Prisma.Decimal(45) },
  });

  // §6: a plan is not a spraying schedule. Two of these are the customer's
  // to carry out, which is the whole point of integrated pest management.
  const plannedInspection = await prisma.inspection.findFirst({
    where: { status: 'COMPLETED' },
    orderBy: { createdAt: 'asc' },
  });
  if (plannedInspection) {
    await prisma.treatmentPlan.create({
      data: {
        reference: 'PLN-2026-000001',
        inspectionId: plannedInspection.id,
        summary:
          'Rodent pressure from the loading bay, with cockroach activity around the drains. Chemical work alone will not hold without the proofing and housekeeping items.',
        agreedAt: daysFromNow(-25),
        items: {
          create: [
            {
              order: 1,
              kind: 'BAIT_AND_TRAPS',
              owner: 'COMPANY',
              description:
                'External bait stations on the perimeter, 8 points to the site plan',
              frequency: 'Checked every visit',
            },
            {
              order: 2,
              kind: 'CHEMICAL',
              owner: 'COMPANY',
              description:
                'Residual treatment to drain runs and wall/floor junctions',
              frequency: 'Monthly',
            },
            {
              order: 3,
              kind: 'PROOFING',
              owner: 'CUSTOMER',
              description:
                'Fit brush seals to both loading-bay doors and close the gap under the raw store door',
            },
            {
              order: 4,
              kind: 'SANITATION',
              owner: 'CUSTOMER',
              description:
                'Move waste to lidded bins and stop overnight open storage near the raw material store',
              frequency: 'Daily',
            },
            {
              order: 5,
              kind: 'MONITORING',
              owner: 'COMPANY',
              description:
                'Insect monitors in the production hall, read and recorded each visit',
              frequency: 'Every visit',
            },
            {
              order: 6,
              kind: 'FOLLOW_UP',
              owner: 'COMPANY',
              description:
                'Re-treat at no charge if activity persists 14 days after a treatment',
            },
          ],
        },
      },
    });
  }

  console.log('Invoices and payments…');
  const invSubtotal = new Prisma.Decimal(2500);
  const invTax = invSubtotal.mul(14).div(100);
  const paidInvoice = await prisma.invoice.create({
    data: {
      reference: 'INV-2026-000001',
      customerId: customers[1].id,
      contractId: contract.id,
      status: 'PAID',
      issueDate: daysFromNow(-8),
      dueDate: daysFromNow(7),
      taxRate: new Prisma.Decimal(14),
      subtotal: invSubtotal,
      taxTotal: invTax,
      total: invSubtotal.add(invTax),
      amountPaid: invSubtotal.add(invTax),
      lines: {
        create: [
          {
            description: 'Monthly rodent baiting — visit 1',
            quantity: new Prisma.Decimal(1),
            unitPrice: invSubtotal,
            lineTotal: invSubtotal,
          },
        ],
      },
    },
  });
  await prisma.payment.create({
    data: {
      invoiceId: paidInvoice.id,
      amount: invSubtotal.add(invTax),
      method: 'BANK_TRANSFER',
      paidAt: daysFromNow(-2),
      reference: 'TRF-99120',
    },
  });

  // An overdue invoice, so the receivables figure isn't zero.
  const overdueSub = new Prisma.Decimal(3000);
  const overdueTax = overdueSub.mul(14).div(100);
  await prisma.invoice.create({
    data: {
      reference: 'INV-2026-000002',
      customerId: customers[0].id,
      status: 'OVERDUE',
      issueDate: daysFromNow(-40),
      dueDate: daysFromNow(-10),
      taxRate: new Prisma.Decimal(14),
      subtotal: overdueSub,
      taxTotal: overdueTax,
      total: overdueSub.add(overdueTax),
      lines: {
        create: [
          {
            description: 'Quarterly general treatment',
            quantity: new Prisma.Decimal(1),
            unitPrice: overdueSub,
            lineTotal: overdueSub,
          },
        ],
      },
    },
  });

  const partialSub = new Prisma.Decimal(5200);
  const partialTax = partialSub.mul(14).div(100);
  const partial = await prisma.invoice.create({
    data: {
      reference: 'INV-2026-000003',
      customerId: customers[4].id,
      status: 'PARTIALLY_PAID',
      issueDate: daysFromNow(-6),
      dueDate: daysFromNow(9),
      taxRate: new Prisma.Decimal(14),
      subtotal: partialSub,
      taxTotal: partialTax,
      total: partialSub.add(partialTax),
      amountPaid: new Prisma.Decimal(2000),
      lines: {
        create: [
          {
            description: 'Hotel-wide preventive treatment',
            quantity: new Prisma.Decimal(1),
            unitPrice: partialSub,
            lineTotal: partialSub,
          },
        ],
      },
    },
  });
  await prisma.payment.create({
    data: {
      invoiceId: partial.id,
      amount: new Prisma.Decimal(2000),
      method: 'CASH',
      paidAt: daysFromNow(-1),
    },
  });

  console.log('Finance: treasury, claims, a supplier bill, the ledger…');
  await ensureChartOfAccounts(prisma);
  const ledger = new LedgerService(prisma as never);
  const financeUser = byRole('FINANCE');
  const boss = users.find((u) => u.role.name === 'SENIOR_MANAGEMENT')!;
  const actor = { sub: boss.id, role: 'SENIOR_MANAGEMENT' } as never;
  const treasury = new TreasuryService(prisma as never, ledger);
  const cashBox = await prisma.treasuryAccount.findFirstOrThrow({
    where: { code: 'CASH-MAIN' },
  });
  const bank =
    (await prisma.treasuryAccount.findUnique({
      where: { code: 'BANK-CIB' },
    })) ??
    (await treasury.create(
      {
        code: 'BANK-CIB',
        name: 'CIB current account',
        kind: 'BANK',
        bankName: 'CIB',
        accountNumber: '100-2003-4455',
      },
      actor,
    ));
  // Journals were cleared above, so the opening balances are posted again;
  // post() is idempotent on the account, so a re-run never doubles them.
  // Dated before the oldest document below (the exhibition stand, 76 days
  // ago) and large enough for the cash paid out of the box since, so its
  // statement never runs below zero once every claim is on the books.
  for (const [account, amount] of [
    [cashBox, 40000],
    [bank, 150000],
  ] as const) {
    await prisma.$transaction((tx) =>
      ledger.post(tx, {
        date: daysFromNow(-90),
        memo: { key: 'openingBalance', params: { account: account.name } },
        sourceType: 'OPENING_BALANCE',
        sourceId: account.id,
        postedById: boss.id,
        lines: [
          { accountId: account.ledgerAccountId, debit: amount },
          { systemKey: 'OPENING_BALANCE', credit: amount },
        ],
      }),
    );
  }
  await prisma.payment.updateMany({
    where: { method: 'BANK_TRANSFER' },
    data: { treasuryAccountId: bank.id },
  });

  // Expense claims at every stage of the approval workflow.
  await prisma.expense.createMany({
    data: [
      {
        category: 'FUEL',
        amount: new Prisma.Decimal(650),
        incurredOn: daysFromNow(-12),
        description: 'Diesel for the Nasr City van',
        payee: 'Wataniya station',
        status: 'PAID',
        recordedById: supervisor.id,
        approvedById: financeUser.id,
        approvedAt: daysFromNow(-11),
        paidFromId: cashBox.id,
        paidAt: daysFromNow(-10),
      },
      {
        category: 'RENT',
        amount: new Prisma.Decimal(12000),
        incurredOn: daysFromNow(-5),
        description: 'Branch office rent — this month',
        payee: 'Landlord',
        status: 'APPROVED',
        recordedById: financeUser.id,
        approvedById: boss.id,
        approvedAt: daysFromNow(-4),
      },
      {
        category: 'VEHICLE_MAINTENANCE',
        amount: new Prisma.Decimal(420),
        incurredOn: daysFromNow(-2),
        description: 'Puncture repair and tyre balancing',
        payee: 'Al-Amal tyres',
        status: 'PENDING_APPROVAL',
        recordedById: technician.id,
      },
      {
        category: 'OTHER',
        amount: new Prisma.Decimal(95),
        incurredOn: daysFromNow(-1),
        description: 'Parking fees at the hotel job',
        status: 'PENDING_APPROVAL',
        recordedById: technician.id,
      },
      {
        category: 'EQUIPMENT',
        amount: new Prisma.Decimal(3100),
        incurredOn: daysFromNow(-9),
        description: 'Replacement sprayer lance (duplicate claim)',
        status: 'REJECTED',
        rejectedReason: 'Already bought on the supplier bill',
        recordedById: supervisor.id,
        approvedById: financeUser.id,
        approvedAt: daysFromNow(-8),
      },
    ],
  });

  // A requisition waiting for the operations manager.
  const trap = await prisma.product.findFirst({ where: { code: 'PRD-TRAP' } });
  if (trap) {
    await prisma.purchaseRequisition.create({
      data: {
        reference: 'PR-2026-000001',
        warehouseId: mainWarehouse.id,
        status: 'PENDING_APPROVAL',
        submittedAt: daysFromNow(-1),
        neededBy: daysFromNow(10),
        justification:
          "Glue-trap stock will not cover next month's hotel visits",
        requestedById: supervisor.id,
        lines: {
          create: [
            {
              productId: trap.id,
              quantity: new Prisma.Decimal(60),
              estimatedUnitCost: new Prisma.Decimal(12),
            },
          ],
        },
      },
    });
  }

  // A garage bill, posted and part-paid, so payables have something open.
  const garage = await prisma.supplier.upsert({
    where: { code: 'SUP-GARAGE' },
    update: {},
    create: {
      code: 'SUP-GARAGE',
      name: 'Al-Mostakbal Auto Service',
      phone: '+20 2 2401 5566',
      paymentTermsDays: 30,
    },
  });
  const vehicleAccount = await prisma.ledgerAccount.findUniqueOrThrow({
    where: { systemKey: 'EXPENSE_VEHICLE' },
  });
  const payables = new PayablesService(prisma as never, ledger, {
    resolveUrl: (k: string) => Promise.resolve(k),
  } as never);
  const bill = await payables.createBill(
    {
      supplierId: garage.id,
      supplierInvoiceNo: 'MS-7781',
      billDate: daysFromNow(-20).toISOString(),
      taxRate: 14,
      lines: [
        {
          description: 'Van service: brakes and oil',
          ledgerAccountId: vehicleAccount.id,
          quantity: 1,
          unitCost: 1800,
        },
      ],
    },
    actor,
  );
  await payables.postBill(bill.id, actor);
  await payables.createPayment(
    {
      supplierId: garage.id,
      treasuryAccountId: bank.id,
      amount: 1000,
      method: 'BANK_TRANSFER',
      paidAt: daysFromNow(-3).toISOString(),
      externalReference: 'TRF-55120',
      allocations: [{ billId: bill.id, amount: 1000 }],
    },
    actor,
  );

  console.log('HR: departments, employee files, leave, a paid payroll month…');
  await ensureLeaveTypes(prisma);
  const reference = new ReferenceService(prisma as never);
  const permissionsStub = { has: () => Promise.resolve(true) };
  const leave = new LeaveService(
    prisma as never,
    reference,
    permissionsStub as never,
  );
  const payroll = new PayrollService(
    prisma as never,
    leave,
    ledger,
    {} as never,
  );
  const opsManager = byRole('OPERATIONS_MANAGER');
  const [opsDept, finDept, adminDept] = await serial([
    () =>
      prisma.department.create({
        data: {
          code: 'OPS',
          nameAr: 'العمليات',
          nameEn: 'Operations',
          managerId: opsManager.id,
        },
      }),
    () =>
      prisma.department.create({
        data: {
          code: 'FIN',
          nameAr: 'المالية',
          nameEn: 'Finance',
          managerId: financeUser.id,
        },
      }),
    () =>
      prisma.department.create({
        data: {
          code: 'ADM',
          nameAr: 'الإدارة',
          nameEn: 'Administration',
          managerId: boss.id,
        },
      }),
  ]);
  // Role → [job title, department, salary, line manager].
  const jobs: Record<string, [string, string, number, string | null]> = {
    SENIOR_MANAGEMENT: ['General manager', adminDept.id, 45000, null],
    OPERATIONS_MANAGER: ['Operations manager', opsDept.id, 28000, boss.id],
    SALES: ['Sales executive', adminDept.id, 12000, boss.id],
    SUPERVISOR: ['Field supervisor', opsDept.id, 14000, opsManager.id],
    TECHNICIAN: ['Pest control technician', opsDept.id, 8500, supervisor.id],
    WAREHOUSE: ['Storekeeper', opsDept.id, 9000, opsManager.id],
    FINANCE: ['Accountant', finDept.id, 16000, boss.id],
    QUALITY_OFFICER: [
      'Quality & safety officer',
      opsDept.id,
      13000,
      opsManager.id,
    ],
    MARKETING: ['Marketing specialist', adminDept.id, 11000, boss.id],
  };
  const lastYear = new Date().getUTCFullYear() - 1;
  let n = 0;
  for (const u of users) {
    const job = jobs[u.role.name];
    if (!job) continue;
    n++;
    await prisma.employeeProfile.create({
      data: {
        userId: u.id,
        employeeNo: `EMP-${String(n).padStart(4, '0')}`,
        jobTitle: job[0],
        departmentId: job[1],
        basicSalary: new Prisma.Decimal(job[2]),
        managerId: job[3],
        hireDate: new Date(Date.UTC(lastYear, (n * 2) % 12, 1)),
        paymentMethod: 'BANK_TRANSFER',
        bankName: 'CIB',
        bankAccount: `100-2003-${String(4400 + n)}`,
        phone: `+20 10 0000 ${String(1000 + n)}`,
      },
    });
  }
  await prisma.payComponent.createMany({
    data: [
      {
        userId: technician.id,
        kind: 'ALLOWANCE',
        label: 'Transport allowance',
        amount: new Prisma.Decimal(750),
      },
      {
        userId: technician.id,
        kind: 'ALLOWANCE',
        label: 'Field hazard allowance',
        amount: new Prisma.Decimal(500),
      },
      {
        userId: supervisor.id,
        kind: 'ALLOWANCE',
        label: 'Transport allowance',
        amount: new Prisma.Decimal(1000),
      },
      {
        userId: supervisor.id,
        kind: 'DEDUCTION',
        label: 'Salary advance instalment',
        amount: new Prisma.Decimal(600),
      },
      {
        userId: financeUser.id,
        kind: 'DEDUCTION',
        label: 'Medical insurance share',
        amount: new Prisma.Decimal(350),
      },
    ],
  });
  const year = new Date().getUTCFullYear();
  await prisma.publicHoliday.createMany({
    data: [
      {
        date: new Date(Date.UTC(year, 9, 6)),
        nameAr: 'عيد القوات المسلحة',
        nameEn: 'Armed Forces Day',
      },
      {
        date: new Date(Date.UTC(year, 0, 7)),
        nameAr: 'عيد الميلاد المجيد',
        nameEn: 'Coptic Christmas',
      },
      {
        date: new Date(Date.UTC(year, 6, 23)),
        nameAr: 'عيد ثورة 23 يوليو',
        nameEn: 'Revolution Day',
      },
    ],
    skipDuplicates: true,
  });
  await leave.generateBalances(year);
  const annualType = await prisma.leaveType.findUniqueOrThrow({
    where: { code: 'ANNUAL' },
  });
  const unpaidType = await prisma.leaveType.findUniqueOrThrow({
    where: { code: 'UNPAID' },
  });
  const bossActor = { sub: boss.id, role: 'SENIOR_MANAGEMENT' } as never;
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  // Waiting on the supervisor, who is the technician's line manager.
  await leave.create(
    technician.id,
    {
      leaveTypeId: annualType.id,
      startDate: iso(daysFromNow(10)),
      endDate: iso(daysFromNow(12)),
      reason: 'Family wedding in Assiut',
    },
    { sub: technician.id, role: 'TECHNICIAN' } as never,
  );
  // Last month: an approved annual leave and a day of unpaid leave, so the
  // register and the payroll both show them.
  const now = new Date();
  const prevMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  const inPrev = (day: number) =>
    iso(
      new Date(
        Date.UTC(prevMonth.getUTCFullYear(), prevMonth.getUTCMonth(), day),
      ),
    );
  // The first day from the 13th that is not Friday, the default rest day.
  let d13 = 13;
  while (new Date(`${inPrev(d13)}T00:00:00Z`).getUTCDay() === 5) d13++;
  const workday = inPrev(d13);
  if (prevMonth.getUTCFullYear() === year) {
    const salesLeave = await leave.create(
      byRole('SALES').id,
      {
        leaveTypeId: annualType.id,
        startDate: inPrev(8),
        endDate: inPrev(10),
        reason: 'Rest after the exhibition',
      },
      bossActor,
    );
    await leave.approve(salesLeave.id, { note: 'Enjoy' }, bossActor);
    const unpaid = await leave.create(
      byRole('WAREHOUSE').id,
      {
        leaveTypeId: unpaidType.id,
        startDate: workday,
        endDate: workday,
        reason: 'Personal matter',
      },
      bossActor,
    );
    await leave.approve(unpaid.id, {}, bossActor);
  }
  const run = await payroll.create(
    { year: prevMonth.getUTCFullYear(), month: prevMonth.getUTCMonth() + 1 },
    bossActor,
  );
  await payroll.approve(run.id, bossActor);
  await payroll.markPaid(
    run.id,
    {
      treasuryAccountId: bank.id,
      paidOn: iso(
        new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
      ),
    },
    { sub: financeUser.id, role: 'FINANCE' } as never,
  );

  console.log('Permission exceptions…');
  // One temporary exception, so the Roles & permissions screen has something
  // to show: the supervisor covers purchase approvals while finance is away.
  // The Permission row is normally written by the API on boot; upserted here
  // because this script may run against a database the API has never seen.
  await prisma.permission.upsert({
    where: { key: 'procurement.approve' },
    update: {},
    create: {
      key: 'procurement.approve',
      module: 'procurement',
      action: 'approve',
    },
  });
  const admin = users.find((u) => u.role.name === 'SENIOR_MANAGEMENT');
  await prisma.userPermissionOverride.upsert({
    where: {
      userId_permissionKey: {
        userId: supervisor.id,
        permissionKey: 'procurement.approve',
      },
    },
    update: { expiresAt: daysFromNow(14) },
    create: {
      userId: supervisor.id,
      permissionKey: 'procurement.approve',
      effect: 'ALLOW',
      reason: 'Covering purchase approvals while finance is on leave',
      expiresAt: daysFromNow(14),
      grantedById: admin?.id,
    },
  });

  console.log('Marketing campaigns, leads and targets…');
  const marketer = byRole('MARKETING');
  const sales = byRole('SALES');
  const fbCampaign = await prisma.marketingCampaign.create({
    data: {
      reference: 'MKT-2026-000001',
      name: 'Summer cockroach season — Facebook',
      channel: 'FACEBOOK',
      status: 'ACTIVE',
      objective: 'Restaurant and café leads in Nasr City and Heliopolis.',
      targetAudience: 'Food service owners, 25-55',
      startDate: daysFromNow(-45),
      endDate: daysFromNow(15),
      budget: new Prisma.Decimal(15000),
      ownerId: marketer.id,
      createdById: marketer.id,
      ads: {
        create: [
          {
            name: 'Carousel — kitchen hygiene',
            placement: 'Feed, Cairo, 25-55',
            trackingCode: 'FB-SUMMER-01',
            status: 'ACTIVE',
            impressions: 48200,
            clicks: 1310,
          },
          {
            name: 'Video — 60-second inspection',
            placement: 'Reels',
            trackingCode: 'FB-SUMMER-02',
            status: 'PAUSED',
            impressions: 21000,
            clicks: 402,
          },
        ],
      },
    },
    include: { ads: true },
  });
  const expoCampaign = await prisma.marketingCampaign.create({
    data: {
      reference: 'MKT-2026-000002',
      name: 'Food Africa exhibition stand',
      channel: 'EXHIBITION',
      status: 'COMPLETED',
      startDate: daysFromNow(-80),
      endDate: daysFromNow(-77),
      budget: new Prisma.Decimal(25000),
      ownerId: marketer.id,
      createdById: boss.id,
    },
  });
  await prisma.expense.createMany({
    data: [
      {
        category: 'MARKETING',
        amount: new Prisma.Decimal(6400),
        incurredOn: daysFromNow(-30),
        description: 'Facebook ads — first month',
        payee: 'Meta Platforms',
        status: 'PAID',
        campaignId: fbCampaign.id,
        recordedById: marketer.id,
        approvedById: financeUser.id,
        approvedAt: daysFromNow(-29),
        paidFromId: cashBox.id,
        paidAt: daysFromNow(-28),
      },
      {
        category: 'MARKETING',
        amount: new Prisma.Decimal(22000),
        incurredOn: daysFromNow(-78),
        description: 'Exhibition stand and printed brochures',
        payee: 'Expo organiser',
        status: 'PAID',
        campaignId: expoCampaign.id,
        recordedById: marketer.id,
        approvedById: boss.id,
        approvedAt: daysFromNow(-77),
        paidFromId: cashBox.id,
        paidAt: daysFromNow(-76),
      },
      {
        category: 'MARKETING',
        amount: new Prisma.Decimal(3100),
        incurredOn: daysFromNow(-3),
        description: 'Facebook ads — boost',
        status: 'PENDING_APPROVAL',
        campaignId: fbCampaign.id,
        recordedById: marketer.id,
      },
    ],
  });
  const leadSpecs = [
    // [ref, name, company, phone, status, source, campaign, ad, assignee, days ago]
    [
      'LD-2026-000001',
      'Karim Adel',
      'Koshary El Tahrir',
      '01001112233',
      'NEW',
      'CAMPAIGN',
      fbCampaign.id,
      fbCampaign.ads[0].id,
      marketer.id,
      1,
    ],
    [
      'LD-2026-000002',
      'Mona Samir',
      'Beano’s Café',
      '01112223344',
      'CONTACTED',
      'CAMPAIGN',
      fbCampaign.id,
      fbCampaign.ads[0].id,
      marketer.id,
      6,
    ],
    [
      'LD-2026-000003',
      'Ahmed Fawzy',
      'Fawzy Bakery',
      '01223334455',
      'QUALIFIED',
      'CAMPAIGN',
      fbCampaign.id,
      fbCampaign.ads[1].id,
      marketer.id,
      12,
    ],
    [
      'LD-2026-000004',
      'Sara Nabil',
      'Nile Towers Residence',
      '01034445566',
      'LOST',
      'REFERRAL',
      null,
      null,
      sales.id,
      20,
    ],
    [
      'LD-2026-000005',
      'Omar Hassan',
      null,
      '01545556677',
      'NEW',
      'WALK_IN',
      null,
      null,
      null,
      0,
    ],
  ] as const;
  for (const [
    reference,
    contactName,
    companyName,
    phone,
    status,
    source,
    campaignId,
    adId,
    assignedToId,
    ago,
  ] of leadSpecs) {
    const createdAt = daysFromNow(-ago);
    const reached = (s: string[]) =>
      s.includes(status) ? daysFromNow(-ago + 1) : null;
    await prisma.lead.create({
      data: {
        reference,
        contactName,
        companyName,
        phone,
        phoneNormalized: phone.slice(-10),
        status,
        source,
        campaignId,
        adId,
        assignedToId,
        createdById: assignedToId ?? marketer.id,
        customerType: 'COMMERCIAL',
        facilityType: 'RESTAURANT',
        city: 'Cairo',
        createdAt,
        contactedAt: reached(['CONTACTED', 'QUALIFIED', 'LOST']),
        qualifiedAt: reached(['QUALIFIED']),
        lostAt: status === 'LOST' ? daysFromNow(-ago + 5) : null,
        lostReason: status === 'LOST' ? 'PRICE' : null,
        nextFollowUpAt:
          status === 'CONTACTED'
            ? daysFromNow(-1)
            : status === 'QUALIFIED'
              ? daysFromNow(2)
              : null,
        activities:
          status === 'NEW'
            ? undefined
            : {
                create: [
                  {
                    kind: 'CALL',
                    userId: assignedToId ?? marketer.id,
                    occurredAt: daysFromNow(-ago + 1),
                    durationMinutes: 8,
                    outcome: 'Interested, asked for a visit',
                  },
                ],
              },
      },
    });
  }
  // The demo contract's quote was won from the exhibition.
  await prisma.lead.create({
    data: {
      reference: 'LD-2026-000006',
      contactName: 'Facility manager',
      companyName: customers[1].name,
      phone: '01099990000',
      phoneNormalized: '1099990000',
      status: 'WON',
      source: 'CAMPAIGN',
      campaignId: expoCampaign.id,
      assignedToId: marketer.id,
      createdById: marketer.id,
      customerId: customers[1].id,
      estimatedValue: new Prisma.Decimal(48000),
      createdAt: daysFromNow(-76),
      contactedAt: daysFromNow(-70),
      qualifiedAt: daysFromNow(-40),
      quotedAt: daysFromNow(-20),
      wonAt: daysFromNow(-10),
      convertedAt: daysFromNow(-40),
      quotes: { connect: { id: quote.id } },
      activities: {
        create: [
          {
            kind: 'EVENT',
            userId: marketer.id,
            occurredAt: daysFromNow(-76),
            location: 'Egypt International Exhibition Center',
            outcome: 'Met at the stand',
          },
          {
            kind: 'SITE_VISIT',
            userId: marketer.id,
            occurredAt: daysFromNow(-45),
            outcome: 'Walked the production site with the facility manager',
          },
        ],
      },
    },
  });
  await prisma.marketingActivity.create({
    data: {
      kind: 'FIELD_CANVASS',
      userId: marketer.id,
      campaignId: fbCampaign.id,
      occurredAt: daysFromNow(-2),
      durationMinutes: 180,
      location: 'Abbas El Akkad St., Nasr City',
      outcome: '40 flyers, 3 restaurants asked for a call back',
    },
  });
  const thisMonth = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
  );
  await prisma.marketingTarget.create({
    data: {
      userId: marketer.id,
      month: thisMonth,
      leadsTarget: 20,
      wonTarget: 3,
      visitsTarget: 12,
      revenueTarget: new Prisma.Decimal(100000),
      setById: boss.id,
    },
  });

  console.log('Inspection & QA: audits, a non-conformance and its actions…');
  const qualityOfficer = byRole('QUALITY_OFFICER');
  const qaTemplate = await prisma.checklistTemplate.create({
    data: {
      code: 'QA-FIELD',
      nameEn: 'QA field audit',
      nameAr: 'تدقيق الجودة الميداني',
      purpose: 'QA_AUDIT',
      passMark: 85,
      items: {
        create: [
          {
            order: 1,
            weight: 3,
            isCritical: true,
            promptEn: 'Bait stations secured, labelled and tamper-resistant',
            promptAr: 'محطات الطعوم مثبتة وموسومة ومقاومة للعبث',
          },
          {
            order: 2,
            weight: 3,
            isCritical: true,
            promptEn: 'Products used match the approved list and label rates',
            promptAr: 'المواد المستخدمة مطابقة للقائمة المعتمدة ومعدلات الملصق',
          },
          {
            order: 3,
            weight: 2,
            isCritical: false,
            promptEn: 'Device map and service report on file at the site',
            promptAr: 'خريطة المصائد وتقرير الخدمة متوفران في الموقع',
          },
          {
            order: 4,
            weight: 1,
            isCritical: false,
            promptEn: 'Technician in full PPE and uniform',
            promptAr: 'الفني يرتدي معدات الوقاية والزي كاملًا',
          },
          {
            order: 5,
            weight: 1,
            isCritical: false,
            promptEn: 'Customer briefed on findings and advice',
            promptAr: 'إطلاع العميل على الملاحظات والتوصيات',
          },
        ],
      },
    },
    include: { items: { orderBy: { order: 'asc' } } },
  });
  const approvedWo = await prisma.workOrder.findFirst({
    where: { status: 'APPROVED' },
    include: { visit: { include: { site: true } } },
  });
  if (approvedWo) {
    await prisma.qualityAudit.create({
      data: {
        reference: 'QA-2026-000001',
        kind: 'WORK_ORDER',
        status: 'COMPLETED',
        templateId: qaTemplate.id,
        workOrderId: approvedWo.id,
        siteId: approvedWo.visit.siteId,
        branchId: approvedWo.visit.site.branchId,
        auditorId: qualityOfficer.id,
        auditeeId: approvedWo.visit.technicianId,
        scheduledAt: daysFromNow(-3),
        startedAt: daysFromNow(-3),
        completedAt: daysFromNow(-3),
        passMark: 85,
        scorePercent: new Prisma.Decimal(90),
        outcome: 'CONDITIONAL',
        customerRating: 4,
        summary: 'Good job overall; the device map on site was out of date.',
        answers: {
          create: qaTemplate.items.map((item) => ({
            itemId: item.id,
            result: item.order === 4 ? 'FAIL' : 'PASS',
            note: item.order === 4 ? 'No face shield during decanting' : null,
          })),
        },
      },
    });
  }
  const siteAudit = await prisma.qualityAudit.create({
    data: {
      reference: 'QA-2026-000002',
      kind: 'SITE',
      status: 'COMPLETED',
      templateId: qaTemplate.id,
      siteId: factorySite.id,
      branchId: factorySite.branchId,
      auditorId: qualityOfficer.id,
      auditeeId: technician.id,
      scheduledAt: daysFromNow(-8),
      startedAt: daysFromNow(-8),
      completedAt: daysFromNow(-8),
      passMark: 85,
      scorePercent: new Prisma.Decimal(70),
      outcome: 'FAIL',
      criticalFailures: 1,
      summary: 'Two perimeter stations found open and unlabelled.',
      answers: {
        create: qaTemplate.items.map((item) => ({
          itemId: item.id,
          result: item.order === 1 ? 'FAIL' : 'PASS',
          note:
            item.order === 1 ? 'Stations BS-03 and BS-06 open, no label' : null,
        })),
      },
    },
  });
  await prisma.qualityAudit.create({
    data: {
      reference: 'QA-2026-000003',
      kind: 'SITE',
      status: 'PLANNED',
      templateId: qaTemplate.id,
      siteId: factorySite.id,
      branchId: factorySite.branchId,
      auditorId: qualityOfficer.id,
      auditeeId: technician.id,
      scheduledAt: daysFromNow(5),
      passMark: 85,
    },
  });
  await prisma.nonConformance.create({
    data: {
      reference: 'NCR-2026-000001',
      source: 'AUDIT',
      status: 'ACTION_PLANNED',
      severity: 'HIGH',
      title: 'Bait stations secured, labelled and tamper-resistant',
      description:
        'QA-2026-000002: stations BS-03 and BS-06 were open and unlabelled on the perimeter.',
      auditId: siteAudit.id,
      checklistItemId: qaTemplate.items[0].id,
      siteId: factorySite.id,
      raisedById: qualityOfficer.id,
      ownerId: supervisor.id,
      dueDate: daysFromNow(10),
      rootCause:
        'Station lids not re-locked after refill; no lid check in the round.',
      rootCauseCategory: 'METHOD',
      actions: {
        create: [
          {
            reference: 'CAPA-2026-000001',
            kind: 'CORRECTION',
            status: 'DONE',
            description: 'Lock and label BS-03 and BS-06 on the next visit.',
            ownerId: technician.id,
            dueDate: daysFromNow(-4),
            startedAt: daysFromNow(-6),
            completedAt: daysFromNow(-5),
            completionNote: 'Both stations locked and relabelled.',
          },
          {
            reference: 'CAPA-2026-000002',
            kind: 'PREVENTIVE',
            status: 'OPEN',
            description:
              'Add a "lid locked" check to the device round for every station.',
            ownerId: warehouseUser.id,
            dueDate: daysFromNow(-1),
          },
        ],
      },
    },
  });

  console.log('Reports: pest observations and a fortnight of attendance…');
  // The pest-activity report reads what technicians observed on completed
  // jobs; give each completed job a sighting or two so its trend has data.
  const completedJobs = await prisma.workOrder.findMany({
    where: { completedAt: { not: null } },
    orderBy: { completedAt: 'asc' },
    select: { id: true },
  });
  const severities = ['LOW', 'MEDIUM', 'HIGH', 'MEDIUM', 'LOW'] as const;
  for (const [i, job] of completedJobs.entries()) {
    await prisma.visitObservation.createMany({
      data: [
        {
          workOrderId: job.id,
          pestTypeId: pests[i % pests.length].id,
          severity: severities[i % severities.length],
          locationNote: 'Kitchen / store room',
        },
        ...(i % 2 === 0
          ? [
              {
                workOrderId: job.id,
                pestTypeId: pests[(i + 1) % pests.length].id,
                severity: 'LOW' as const,
              },
            ]
          : []),
      ],
    });
  }
  // Attendance for the field and warehouse staff over the last two weeks,
  // skipping Fridays (the weekly rest day). Upserted: the register is not
  // wiped with the operational tables, so a re-seed must not duplicate it.
  for (let back = 14; back >= 1; back--) {
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    day.setUTCDate(day.getUTCDate() - back);
    if (day.getUTCDay() === 5) continue;
    for (const [n, person] of [
      technician,
      supervisor,
      warehouseUser,
    ].entries()) {
      const absent = n === 0 && back === 6;
      const checkInAt = new Date(
        day.getTime() + (5 + n) * 3600_000 + 15 * 60_000 * (back % 3),
      );
      const checkOutAt = new Date(day.getTime() + (14 + n) * 3600_000);
      await prisma.attendance.upsert({
        where: { userId_date: { userId: person.id, date: day } },
        update: {},
        create: {
          userId: person.id,
          date: day,
          status: absent ? 'ABSENT' : 'PRESENT',
          checkInAt: absent ? null : checkInAt,
          checkOutAt: absent ? null : checkOutAt,
          recordedById: supervisor.id,
        },
      });
    }
  }

  console.log('Customer portal login…');
  // A portal account for the customer whose work has been reviewed, so the
  // portal has service reports to show. Users are not wiped with the
  // operational tables, so this upserts and re-links it to the fresh rows.
  const released = await prisma.workOrder.findFirst({
    where: { status: { in: ['APPROVED', 'CLOSED'] } },
    orderBy: { completedAt: 'desc' },
    select: { visit: { select: { site: { select: { customerId: true } } } } },
  });
  const portalCustomerId = released?.visit.site.customerId ?? customers[1].id;
  const portalContact = await prisma.customerContact.findFirst({
    where: { customerId: portalCustomerId, isPrimary: true },
    select: { id: true },
  });
  const customerRole = await prisma.role.upsert({
    where: { name: 'CUSTOMER' },
    update: {},
    create: { name: 'CUSTOMER' },
  });
  await prisma.user.upsert({
    where: { email: 'portal@ipcms.dev' },
    update: {
      roleId: customerRole.id,
      customerId: portalCustomerId,
      customerContactId: portalContact?.id ?? null,
      isActive: true,
    },
    create: {
      email: 'portal@ipcms.dev',
      fullName: 'Customer portal (seed)',
      passwordHash: await bcrypt.hash('ChangeMe123!', 10),
      roleId: customerRole.id,
      customerId: portalCustomerId,
      customerContactId: portalContact?.id ?? null,
    },
  });

  // Last, once every section has written its documents: the invoices,
  // payments and claims this script writes straight to the tables go on the
  // books the same way a real upgrade does. It ran straight after the
  // finance section before, so the paid marketing claims created further
  // down (6,400 and 22,000 from the main cash box) never got a journal and
  // the cash box, P&L and trial balance all left them out. The backfill
  // skips whatever already posted its own entry (the payroll, the supplier
  // bill), so running it here posts each document exactly once.
  const backfilled = await new JournalsService(
    prisma as never,
    ledger,
  ).backfill(actor);
  console.log('Ledger: journalled the documents written directly', backfilled);

  console.log('\nDemo data seeded.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
