#!/usr/bin/env node
/**
 * Walks the manual's own §20 scenario end to end against a running server.
 *
 * §3 lists seventeen steps and §20 restates them as a worked example. Having
 * an endpoint for each is not the same as the cycle working: this creates a
 * genuinely new customer and drives it through to collection, failing loudly
 * at the first step that does not land.
 *
 * Read-only in the sense that matters — it adds records, it never edits or
 * deletes existing ones.
 */
const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'ChangeMe123!';

let token = null;
const steps = [];

async function call(method, path, body, { as } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) {
    const message =
      json && typeof json === 'object' && 'message' in json
        ? JSON.stringify(json.message)
        : String(json).slice(0, 160);
    throw new Error(`${method} ${path} → ${res.status} ${message}`);
  }
  return json;
}

async function signIn(email) {
  const session = await call('POST', '/auth/login', { email, password: PASSWORD });
  token = session.accessToken;
  return session.user.role;
}

function step(n, label, detail) {
  steps.push({ n, label, detail });
  console.log(`  ${String(n).padStart(2)}. ✓ ${label}${detail ? ` — ${detail}` : ''}`);
}

// A stamp keeps re-runs from colliding on the unique customer code.
const stamp = Date.now().toString().slice(-6);

async function main() {
  console.log(`\nManual §20, end to end, against ${API}\n`);

  await signIn('admin@ipcms.dev');

  // 1–2 customer and site
  const customer = await call('POST', '/customers', {
    name: `Cycle Check ${stamp}`,
    type: 'FOOD_SERVICE',
    contacts: [{ name: 'Ops Manager', phone: '01000000000', isPrimary: true }],
  });
  step(1, 'customer registered', customer.code);

  const site = await call('POST', '/sites', {
    customerId: customer.id,
    name: `Cycle Kitchen ${stamp}`,
    address: '1 Test Street',
    city: 'Cairo',
    areaSqm: 250,
  });
  step(2, 'site registered and linked', site.name);

  // 3 service type
  const serviceTypes = await call('GET', '/reference-data/service-types');
  const serviceType = serviceTypes[0];
  step(3, 'service chosen', serviceType.nameEn);

  // 4 inspection booked
  const inspection = await call('POST', '/inspections', {
    customerId: customer.id,
    siteId: site.id,
    scheduledAt: new Date().toISOString(),
  });
  step(4, 'inspection booked', inspection.reference);

  // 5–6 inspection carried out, risk assessed
  const pestTypes = await call('GET', '/reference-data/pest-types');
  const completed = await call('POST', `/inspections/${inspection.id}/complete`, {
    overallSeverity: 'HIGH',
    foodAndWaterSources: 'Open bins by the prep line.',
    entryPoints: 'Gap under the rear door.',
    hygieneAndStorage: 'Pallets flush to the wall.',
    recommendations: 'Proof the door, move to lidded bins, monthly treatment.',
    findings: [
      { pestTypeId: pestTypes[0].id, severity: 'HIGH', locationNote: 'Dry store' },
    ],
  });
  if (completed.status !== 'COMPLETED') throw new Error('inspection did not complete');
  step(5, 'inspection carried out', `${completed.findings.length} finding(s)`);
  step(6, 'risk assessed', completed.overallSeverity);

  // §6 treatment plan
  const plan = await call('POST', `/inspections/${inspection.id}/plan`, {
    summary: 'Chemical work will not hold without the proofing item.',
    items: [
      { kind: 'CHEMICAL', owner: 'COMPANY', description: 'Residual to drain runs', frequency: 'Monthly' },
      { kind: 'PROOFING', owner: 'CUSTOMER', description: 'Fit a brush seal to the rear door' },
    ],
  });
  step(6.5, 'treatment plan agreed (§6)', `${plan.items.length} interventions`);

  // 7 quote
  const quote = await call('POST', '/quotes', {
    customerId: customer.id,
    inspectionId: inspection.id,
    validUntil: new Date(Date.now() + 30 * 86400000).toISOString(),
    taxRate: 14,
    lines: [
      { serviceTypeId: serviceType.id, description: 'Monthly programme', quantity: 12, unitPrice: 900 },
    ],
  });
  step(7, 'quote prepared', `${quote.reference} · ${quote.total}`);

  // 7.5 sent to the customer: a quote goes DRAFT → SENT → ACCEPTED
  await call('PATCH', `/quotes/${quote.id}/send`, {});
  step(7.5, 'quote sent to the customer');

  // 8–9 accepted, becomes a contract
  const contract = await call('POST', `/quotes/${quote.id}/accept`, {
    siteId: site.id,
    frequency: 'MONTHLY',
    startDate: new Date().toISOString(),
    endDate: new Date(Date.now() + 365 * 86400000).toISOString(),
    visitsPerPeriod: 1,
  });
  step(8, 'quote accepted by the customer');
  step(9, 'contract created', contract.reference);

  // 10 visit schedule
  const schedule = await call('POST', `/contracts/${contract.id}/generate-schedule`, {});
  const visits = Array.isArray(schedule) ? schedule : (schedule.visits ?? []);
  if (visits.length === 0) throw new Error('no visits were scheduled');
  step(10, 'visit schedule generated', `${visits.length} visits`);

  // 11 assignment
  //
  // Assigned to the technician who will actually open it. The reference list
  // is all field staff, supervisors included, and a technician is refused a
  // visit booked to someone else — which is correct, and is what caught an
  // earlier version of this script assigning to the wrong person.
  const technicians = await call('GET', '/reference-data/technicians');
  const fieldTech =
    technicians.find((t) => /technician/i.test(t.fullName)) ?? technicians[0];
  const visit = visits[0];
  await call('PATCH', `/visits/${visit.id}/assign`, { technicianId: fieldTech.id });
  step(11, 'visit assigned', fieldTech.fullName);

  // 12–13 the technician does the work
  await signIn('technician@ipcms.dev');
  const workOrder = await call('POST', `/work-orders/start/${visit.id}`, {});
  step(12, 'work started on the phone', workOrder.reference);

  const batches = await call('GET', '/inventory/batches');
  const batch = batches.find((b) => Number(b.quantity) > 0);
  await call('POST', `/work-orders/${workOrder.id}/complete`, {
    treatmentNotes: 'Residual applied to drain runs; bait stations placed.',
    postServiceAdvice: 'Keep the rear door closed outside deliveries.',
    // A real (120x40) PNG: the API checks the bytes and the dimensions.
    customerSignature: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAAoCAYAAAA16j4lAAAAc0lEQVR4nO3RMQEAIBAAoa/gZgP7J9TVDhwVmLXPnRjKhpQNKRtSNqRsSNmQsiFlQ8qGlA0pG1I2pGxI2ZCyIWVDyoaUDSkbUjakbEjZkLIhZUPKhpQNKRtSNqRsSNmQsiFlQ8qGlA0pG1I2pGxI2ZA/+wFRxDRZMMEQXQAAAABJRU5ErkJggg==',
    customerSignerName: 'Store manager',
    signatureMethod: 'TOUCH',
    materials: batch ? [{ batchId: batch.id, quantity: 0.5, dosageNote: '25 ml/L' }] : [],
  });
  step(13, 'materials, signature and advice recorded', batch ? batch.batchNo : 'no stock available');

  // 14 supervisor review
  await signIn('supervisor@ipcms.dev');
  await call('POST', `/work-orders/${workOrder.id}/review`, {
    approved: true,
    notes: 'Work matches the plan.',
  });
  step(14, 'service reviewed and approved');

  // 15 service report
  await signIn('admin@ipcms.dev');
  const report = await call('GET', `/reports/service/${workOrder.id}`);
  if (!report.signed || report.signatures?.length !== 1)
    throw new Error('service report does not show the customer signature');
  step(15, 'service report issued', `${report.materials.length} material line(s), signed`);

  // 16 invoice and collection
  const invoice = await call('POST', '/invoices', {
    customerId: customer.id,
    contractId: contract.id,
    dueDate: new Date(Date.now() + 30 * 86400000).toISOString(),
    taxRate: 14,
    lines: [{ description: 'First monthly visit', quantity: 1, unitPrice: 900 }],
  });
  await call('PATCH', `/invoices/${invoice.id}/issue`, {});
  const paid = await call('POST', `/invoices/${invoice.id}/payments`, {
    amount: Number(invoice.total),
    method: 'BANK_TRANSFER',
  });
  if (paid.status !== 'PAID') throw new Error(`invoice is ${paid.status}, not PAID`);
  // Issuing and collecting must both reach the general ledger.
  for (const sourceType of ['INVOICE', 'CUSTOMER_PAYMENT']) {
    const journals = await call('GET', `/finance/journals?sourceType=${sourceType}&pageSize=100`);
    const memo = sourceType === 'INVOICE' ? `Invoice ${invoice.reference}` : `Payment on ${invoice.reference}`;
    if (!journals.items.some((j) => j.memo === memo)) {
      throw new Error(`no ${sourceType} journal entry for ${invoice.reference}`);
    }
  }
  step(16, 'invoice issued and collected', `${invoice.reference} · ${invoice.total}`);

  // 17 the next visit is already on the calendar
  const remaining = visits.filter((v) => v.id !== visit.id).length;
  if (remaining === 0) throw new Error('no follow-up visit remains');
  step(17, 'next visit already scheduled', `${remaining} remaining on the contract`);

  // 18 the customer follows it all in the portal (بوابة العملاء)
  const portalEmail = `cycle-${stamp}@portal.ipcms.test`;
  await call('POST', `/customers/${customer.id}/portal-users`, {
    contactId: customer.contacts?.[0]?.id,
    email: portalEmail,
    password: PASSWORD,
  });
  await signIn(portalEmail);
  const summary = await call('GET', '/portal/summary');
  if (summary.customer?.code !== customer.code) throw new Error('portal shows another customer');
  const released = await call('GET', `/portal/service-reports/${workOrder.id}`);
  if (released.reference !== workOrder.reference) throw new Error('portal service report mismatch');
  const bills = await call('GET', '/portal/invoices');
  if (!bills.items.some((i) => i.reference === invoice.reference)) throw new Error('invoice missing from the portal');
  // …and nothing else: a portal login is refused on every staff route.
  const refused = await call('GET', '/customers').then(
    () => false,
    (err) => / → 403 /.test(err.message),
  );
  if (!refused) throw new Error('a portal login reached a staff route');
  step(18, 'customer sees the report and invoice in the portal', portalEmail);

  console.log(`\n  ${steps.length} steps, all green.\n`);
}

main().catch((err) => {
  console.error(`\n  ✗ FAILED after ${steps.length} step(s): ${err.message}\n`);
  process.exit(1);
});
