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
| 6 | خطة المكافحة والمعالجة | **partial** | Service types carry the plan. IPM categories (chemical / trap / mechanical / preventive / sanitation / monitoring) are not modelled as a typed plan. |
| 7 | العقود والبرامج الدورية | **complete** | Frequencies, scope, visit counts, dates, renewal. |
| 8 | إدارة الزيارات وأوامر العمل | **complete** | Visit → work order, tracked to closure. |
| 9 | تشغيل الفني من الهاتف | **complete** | `/my-day`: today's visits, start, materials, photos, customer signature, close. |
| 10 | إدارة المبيدات والخامات | **complete** | Product file: active ingredient, registration no., supplier, unit, SDS URL; batches with expiry; usage traced to the work order. |
| 11 | المخازن والمخزون | **complete** | Receipt, issue, transfer, return, damaged, expired, stocktake; low-stock and expiry alerts. |
| 12 | إدارة المعدات والسيارات | **complete** | Custody, status, service dates. |
| 13 | الموظفون والفنيون والفرق | **partial** | Teams, membership and assignment exist. **Training, certificates and employee documents do not.** |
| 14 | الشكاوى وإعادة المعالجة | **partial** | Full complaint loop with mandatory root cause. **Re-treatment is not recorded as its own linked job with a cost.** |
| 15 | الجودة والسلامة | **partial** | Supervisor review exists. **Service checklists, PPE tracking, incidents and training do not.** |
| 16 | الفواتير والتحصيل | **complete** | Invoices, lines, tax, payments, outstanding and overdue. |
| 17 | التقارير | **partial** | 8 of 15 — see below. |
| 18 | لوحة الإدارة اليومية | **partial** | 10 of 11 tiles. **"الفنيون والفرق في العمل" is missing.** |
| 19 | الصلاحيات | **complete** | All 8 roles, enforced server-side and mirrored in the UI. |
| 20 | السيناريو الكامل | **narrative** | The whole chain is walkable in the app. |
| 21 | القيمة الإدارية | **narrative** | Consumption is tied to real work; site history is complete. |
| 22 | الاستخدام اليومي | **narrative** | Dashboard → schedule → work orders → review → invoices. |
| 23 | التوسع المستقبلي | **out of scope** | Explicitly future: customer portal, native field app, WhatsApp, online payment, accounting integration, maps, AI, multi-branch, SaaS. |
| 24 | الخلاصة | **narrative** | — |

## §17 reports: 8 of 15

| Report | State |
|---|---|
| تقرير المعاينة الأولية | ❌ not built |
| تقرير الخدمة والمعالجة | ❌ not built |
| تقرير تاريخ العميل | ❌ not built |
| تقرير تاريخ الموقع | ✅ `/reports/site-history/:siteId` |
| تقرير زيارات العقد | ❌ not built |
| تقرير استهلاك المبيدات والخامات | ✅ `/reports/material-consumption` |
| تقرير المخزون والمخازن | ⚠️ low-stock and expiry alerts only |
| تقرير أداء الفنيين | ✅ `/dashboard/technician-performance` |
| تقرير الشكاوى وإعادة المعالجة | ✅ `/reports/complaints` |
| تقرير العقود التي ستنتهي قريبًا | ✅ on the reports page |
| تقرير المبالغ المستحقة | ✅ on the reports page |
| تقرير الإيرادات والمصروفات | ⚠️ revenue only — **expenses are not modelled anywhere** |
| تقرير ربحية العميل/العقد/المشروع | ❌ not built — needs cost, which does not exist |
| تقرير الأعمال اليومية والشهرية | ❌ not built |

## What is genuinely missing, in order of size

1. **Cost and expenses are not modelled at all.** Without them §17's profitability
   and revenue-vs-expenses reports cannot be built, only faked. This is the single
   largest gap and it is a data-model decision, not a screen.
2. **Quality and safety (§15)** — checklists, PPE, incidents, training records.
3. **Employee records (§13)** — training, certificates, documents.
4. **Seven §17 reports**, listed above.
5. **Re-treatment (§14)** as a first-class linked job with its own cost.
6. **IPM plan typing (§6)** — the six intervention categories as a structured plan.
7. **One dashboard tile (§18)** — technicians and teams currently working.

None of these are blocked by anything. Items 1 and 5 need a decision from the owner
about how cost is captured before they can be built.
