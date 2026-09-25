# Manual coverage

Measured against **دليل تشغيل نظام شركات مكافحة الآفات** (24 sections), section by
section, on 2026-08-20.

The manual is an operating document, not a specification: several sections describe
the business rather than software. Those are marked **narrative** — they are covered
when the flow they describe is possible in the app, not by a screen of their own.

| § | Section | State | Notes |
|---|---|---|---|
| 1 | فكرة النظام | **narrative** | The end-to-end cycle. Realised across the modules below. |
| 2 | الأقسام الرئيسية | **complete** | All 17 named sections exist — see the breakdown below. |
| 3 | دورة تشغيل العميل | **narrative** | The 17-step cycle; every step has a screen. |
| 4 | المعاينة الأولية | **complete** | Findings per pest with severity, area, evidence, location; factors and recommendations. |
| 5 | تقييم المخاطر | **complete** | Overall severity on the inspection, per-finding severity below it. |
| 6 | خطة المكافحة والمعالجة | **complete** | Service types carry the plan. IPM categories (chemical / trap / mechanical / preventive / sanitation / monitoring) are not modelled as a typed plan. |
| 7 | العقود والبرامج الدورية | **complete** | Frequencies, scope, visit counts, dates, renewal. |
| 8 | إدارة الزيارات وأوامر العمل | **complete** | Visit → work order, tracked to closure. |
| 9 | تشغيل الفني من الهاتف | **complete** | `/my-day`: today's visits, start, materials, photos, customer signature, close. |
| 10 | إدارة المبيدات والخامات | **complete** | Product file: active ingredient, registration no., supplier, unit, SDS URL; batches with expiry; usage traced to the work order. |
| 11 | المخازن والمخزون | **complete** | Receipt, issue, transfer between warehouses as one atomic operation, return, damaged, expired, stocktake; custody to a named person or vehicle; low-stock and expiry alerts. |
| 12 | إدارة المعدات والسيارات | **complete** | Custody, status, service dates. |
| 13 | الموظفون والفنيون والفرق | **complete** | Teams and assignment, plus per-person training, certificates, licences, medicals and documents, with expiry surfaced as who cannot be dispatched. |
| 14 | الشكاوى وإعادة المعالجة | **complete** | Full complaint loop with mandatory root cause. **Re-treatment is not recorded as its own linked job with a cost.** |
| 15 | الجودة والسلامة | **complete** | Supervisor review, service checklists (answered per work order, critical items gate sign-off), the incident register, PPE custody via the stock ledger, and training records. |
| 16 | الفواتير والتحصيل | **complete** | Invoices, lines, tax, payments, outstanding and overdue. |
| 17 | التقارير | **complete** | 15 of 15, plus the reports center (`/reports`): 17 filterable reports across finance (revenue, collections, receivables and payables aging, sales, expenses, payroll), operations (technician performance, pest trends, trap and bait stations), inventory, quality (complaints, QA audits), people (attendance) and growth (marketing), by date window, branch, customer, site, technician, pest and warehouse, with charts and server-built CSV/PDF export. Profitability is a contribution margin — overhead is not allocated, deliberately. |
| 18 | لوحة الإدارة اليومية | **complete** | All 11 tiles, plus a Customer 360 page per customer and a dashboard per employee (`/staff/view`, `/my-performance`). |
| 19 | الصلاحيات | **complete** | The manual's 8 roles plus Marketing. A permission catalogue (module × action) with a role matrix administrators edit on the Roles & permissions screen, per-user allow/deny exceptions with expiry, enforced server-side by `@RequirePermission` and mirrored in the UI (nav, buttons). Defaults reproduce the original role matrix route for route. |
| 20 | السيناريو الكامل | **narrative** | The whole chain is walkable in the app. |
| 21 | القيمة الإدارية | **narrative** | Consumption is tied to real work; site history is complete. |
| 22 | الاستخدام اليومي | **narrative** | Dashboard → schedule → work orders → review → invoices. |
| 23 | التوسع المستقبلي | **partly built** | The customer portal is built (`/portal`: the customer's own sites, contracts, visits, reviewed service reports, invoices and complaints, with logins issued from the customer file). Still future: native field app, WhatsApp, online payment, accounting integration, AI, SaaS. |
| 24 | الخلاصة | **narrative** | — |

## §17 reports: 14 of 15

| Report | State |
|---|---|
| تقرير المعاينة الأولية | ✅ `/reports/inspection/:id` |
| تقرير الخدمة والمعالجة | ✅ `/reports/service/:workOrderId` |
| تقرير تاريخ العميل | ✅ `/reports/customer-history/:id` |
| تقرير تاريخ الموقع | ✅ `/reports/site-history/:siteId` |
| تقرير زيارات العقد | ✅ `/reports/contract-visits/:id` |
| تقرير استهلاك المبيدات والخامات | ✅ `/reports/material-consumption` |
| تقرير المخزون والمخازن | ✅ `/reports/stock-position` |
| تقرير أداء الفنيين | ✅ `/dashboard/technician-performance` |
| تقرير الشكاوى وإعادة المعالجة | ✅ `/reports/complaints` |
| تقرير العقود التي ستنتهي قريبًا | ✅ on the reports page |
| تقرير المبالغ المستحقة | ✅ on the reports page |
| تقرير الإيرادات والمصروفات | ⚠️ revenue only — **expenses are not modelled anywhere** |
| تقرير ربحية العميل/العقد/المشروع | ❌ not built — needs cost, which does not exist |
| تقرير الأعمال اليومية والشهرية | ✅ `/reports/activity` |

## What is genuinely missing, in order of size

1. **Cost and expenses are not modelled at all.** Without them §17's profitability
   and revenue-vs-expenses reports cannot be built, only faked. This is the single
   largest gap and it is a data-model decision, not a screen.
2. **Quality and safety (§15)** — checklists, PPE, incidents, training records.
3. **Seven §17 reports**, listed above.
4. **Re-treatment (§14)** as a first-class linked job with its own cost.
5. **IPM plan typing (§6)** — the six intervention categories as a structured plan.

None of these are blocked by anything. Items 1 and 5 need a decision from the owner
about how cost is captured before they can be built.

## Re-audit, 2026-08-21

Checked clause by clause against the manual's own wording rather than against
this document, since the document is only a record of what was claimed. Five
things it asked for were missing and are now built:

| § | What was missing |
| --- | --- |
| 4 | The contributing factors were one free-text box where the manual names three groups — food/water/breeding, entry points, hygiene/storage. Now three fields, asked as three questions. |
| 4 | No photos on the inspection itself; findings each had one. |
| 4 | No facility type on the site. `CustomerType` says who pays, not what is being inspected. |
| 9 | No way to get to the site. The address was printed with nothing to act on. |
| 11 | Transfer between warehouses had enum values and no operation — only two independent adjustments, which lose stock if the second fails. |

Checked and found already correct, having been doubted:

- §7's frequencies — monthly, quarterly, semi-annual, annual and custom all present.
- §18's eleven board items — all eleven appear; expiring stock reaches the
  board through the alerts payload rather than the summary field, which an
  earlier check misread as absent.
- §19's eight roles — exactly the eight in the default matrix (Marketing is an addition beyond the manual).
- §12's traps are modelled as stock, not equipment, which is right: they are
  consumed, not maintained.
- §13's "الفرع" (branch) is absent by design — §23 lists multi-branch under
  future expansion.

### Second pass, same day

| § | What was missing |
| --- | --- |
| 10 | العبوة. The manual names the pack and the unit separately and they are different facts — the unit is what stock is counted in, the pack is what it is bought and issued in. A 5 kg pail of a product measured in kilograms is what turns "order 3" into 15 kg. |

Verified rather than assumed on this pass:

- §3's seventeen steps each have an endpoint, and `scripts/cycle-check.mjs`
  now walks all of them against a running server — §20's own worked example,
  from a new customer through to collection.

### Third pass — §5, §8, §16

The last three sections that had not been re-audited against the manual's own
wording.

| § | What was missing |
| --- | --- |
| 8 | الأولوية. The manual lists priority among the eight things a work order must state. VisitKind carried EMERGENCY, but urgency is a separate axis — a routine visit can become urgent without ceasing to be routine. |
| 16 | The manual allows an invoice to hang off "العقد أو المشروع أو الزيارات". Only the contract link existed. An invoice can now reference a project, and a line can name the visit it charges for. |

§5 was checked and needs nothing: the risk level, its priorities and the
contributing factors are all recorded, and assessment at building or area
level works through findings attached to a SiteArea of that kind.

All 24 sections have now been read clause by clause against the code.

### Full re-read of the manual, cover to cover

| § | What was missing |
| --- | --- |
| 2, 17 | المصروفات. Both sections ask for a revenue **and expenses** report; only revenue existed. Expenses are now recorded by category and §17's report has both halves. Deliberately not folded into job costing — that would count the same materials twice, once as a purchase and again as the cost of the job they went onto. |
| 2, 12 | الفخاخ/المصائد are listed under equipment in both sections, and AssetKind had no TRAP. Consumable glue traps remain stock; a reusable bait station is equipment that gets serviced and held in custody. |
| 9 | تسجيل الآفة. The technician could write notes but could not name the pest seen on the visit. VisitObservation records pest and severity per work order — kept separate from InspectionFinding, because a survey that produces a plan and an observation made while carrying it out answer different questions, and keeping them apart is what makes "is it getting better?" answerable. |
| 17 | تقرير تاريخ الموقع had an endpoint and no way in. |

Checked and found already present, having been doubted: §2's quote line
carries المساحات (`areaSqm`), alongside الأسعار, المدة (`validUntil`) and
الشروط (`terms`).
