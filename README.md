<p align="center">
  <img src="frontend/public/logo.svg" alt="IPCMS" width="320" />
</p>

<h1 align="center">IPCMS</h1>
<p align="center"><b>Integrated Pest Control Management System</b> — نظام إدارة مكافحة الآفات المتكامل</p>

<p align="center">
  <img alt="version" src="https://img.shields.io/badge/version-1.0.0-f59e0b">
  <img alt="license" src="https://img.shields.io/badge/license-UNLICENSED-lightgrey">
  <img alt="node" src="https://img.shields.io/badge/node-22.x-339933?logo=node.js&logoColor=white">
  <img alt="next.js" src="https://img.shields.io/badge/frontend-Next.js-black?logo=next.js">
  <img alt="nestjs" src="https://img.shields.io/badge/backend-NestJS-E0234E?logo=nestjs&logoColor=white">
</p>

---

## نظرة عامة

**IPCMS** منصة تشغيل متكاملة لشركات مكافحة الآفات، تغطي دورة العمل كاملة:

> العميل ← الموقع ← المعاينة ← تقييم المخاطر ← عرض السعر ← العقد ← جدولة الزيارات ← أمر
> العمل ← التنفيذ الميداني ← المواد المستخدمة ← المراجعة ← تقرير الخدمة ← الفاتورة ← التحصيل
> ← التجديد.

**الحالة: الوحدات التشغيلية مكتملة على أساس البنية التحتية (Phase 1/2)** التي تشمل الوضع
الليلي/النهاري، دعم عربي/إنجليزي بواجهة RTL كاملة، نظام تصميم موحّد، جلسات JWT مع تدوير
لتوكنات التحديث، صلاحيات (RBAC) على 8 أدوار وظيفية، سجل تدقيق (Audit Log)، واستعادة كلمة
المرور عبر OTP. تم بناء الدومين كاملًا فوق هذا الأساس: العملاء، المواقع، المعاينات
والنتائج، عروض الأسعار، العقود، الجدولة، أوامر العمل، المخزون، الأصول، الفرق، المشاريع،
الشكاوى، الفوترة والتحصيل، التقارير، والبحث الشامل.

الفجوات المعروفة موثّقة صراحةً في قسم [لم يُنجز بعد](#لم-ينجز-بعد) بدلاً من ترك المستخدم
يكتشفها بنفسه.

## المكوّنات التقنية (Stack)

| الطبقة | التقنيات |
| --- | --- |
| **الواجهة الأمامية** (`frontend/`) | Next.js (App Router) + TypeScript، Tailwind CSS، shadcn/ui، TanStack Query، React Hook Form + Zod، next-intl، next-themes |
| **الخلفية** (`backend/`) | NestJS + TypeScript، REST (Swagger) + GraphQL، WebSocket، Prisma / PostgreSQL، Redis |
| **البنية التحتية** | Docker Compose (Postgres، Redis، Mailpit للبريد المحلي) |

## المتطلبات الأساسية

قبل التثبيت، تأكد من توفر:

- [Node.js](https://nodejs.org) الإصدار `22.x`
- [pnpm](https://pnpm.io) (`npm i -g pnpm`)
- [Docker](https://www.docker.com) و Docker Compose (لتشغيل قاعدة البيانات و Redis محليًا)
- Git

## دليل التثبيت (التشغيل محليًا)

```bash
# 1) استنساخ المستودع
git clone https://github.com/idiibigu/ipcms.git
cd ipcms

# 2) تشغيل Postgres + Redis + Mailpit (محاكي بريد محلي)
docker compose up -d

# 3) إعداد وتشغيل الخلفية (Backend)
cd backend
cp ../.env.example .env      # ثم عيّن JWT_ACCESS_SECRET (انظر أدناه)
pnpm install
pnpm prisma migrate dev
pnpm prisma db seed          # يزرع الأدوار وحسابًا تجريبيًا لكل دور
pnpm dev                     # يعمل على http://localhost:4000

# 4) إعداد وتشغيل الواجهة الأمامية (Frontend) — في طرفية جديدة
cd frontend
pnpm install
pnpm dev                     # يعمل على http://localhost:3000
```

افتح `http://localhost:3000` في المتصفح. صندوق بريد Mailpit متاح على
<http://localhost:8026> — كل رسائل OTP التي يرسلها التطبيق في بيئة التطوير تصل إليه
ولا يغادر شيء منها الجهاز.

### توليد مفتاح JWT

`JWT_ACCESS_SECRET` مطلوب وإلا فشل تسجيل الدخول. لتوليد قيمة عشوائية آمنة:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

## حسابات تجريبية (Dev accounts)

ثمانية حسابات مزروعة، حساب واحد لكل دور، جميعها بكلمة المرور `ChangeMe123!`:
`admin@`, `ops@`, `sales@`, `supervisor@`, `technician@`, `warehouse@`, `finance@`,
`quality@` (كلها على النطاق `@ipcms.dev`).

تجربة تدفّق استعادة كلمة المرور تُغيّر كلمة المرور فعليًا، فقد تنحرف هذه الحسابات عن
القائمة أعلاه. لإعادتها جميعًا:

```bash
cd backend && npx tsx prisma/reset-dev-passwords.ts
```

تسجيل الدخول `/auth/login` محدود بـ 10 محاولات في الدقيقة لكل IP. الاختبار الآلي
يستهلكها بسرعة وتظهر النتيجة كخطأ 429 يبدو وكأنه كلمة مرور خاطئة. لتصفيره:

```bash
docker compose exec redis redis-cli --scan --pattern 'ratelimit:*' | xargs -r docker compose exec -T redis redis-cli DEL
```

## التخزين والبريد الإلكتروني

كلاهما مُهيّأ بالكامل عبر متغيرات البيئة، فنفس الكود يعمل محليًا وفي بيئة الإنتاج.

**التخزين** (`STORAGE_DRIVER`)

| القيمة | السلوك |
| --- | --- |
| `local` (افتراضي) | يكتب داخل `STORAGE_LOCAL_DIR`، ويُقدَّم عبر `/uploads`. لا يحتاج حسابًا خارجيًا. |
| `s3` | أي تخزين متوافق مع S3. عيّن `S3_BUCKET`, `S3_REGION`, و `S3_ENDPOINT` لـ MinIO/R2/Spaces. بيانات الاعتماد تأتي من سلسلة AWS القياسية. |

القرص المحلي مرتبط بالحاوية ويُفقد عند إعادة النشر، لذا **أي نشر بأكثر من نسخة (instance)
واحدة يجب أن يستخدم `s3`** — يطبع التطبيق تحذيرًا إذا بدأ بـ `local` بينما
`NODE_ENV=production`.

**البريد** (`MAIL_HOST`) — لإرسال رموز OTP. يشير افتراضيًا إلى Mailpit؛ عيّنه إلى SES أو
SendGrid أو أي مُرحّل SMTP في الإنتاج، مع `MAIL_USER` / `MAIL_PASSWORD` إذا احتاج المُرحّل
مصادقة. بدون `MAIL_HOST` لا يتظاهر التطبيق بالإرسال: يطبع الرمز في السجلات بمستوى `warn`
ويوضّح ذلك.

## نقاط النهاية (Endpoints)

تُصدّر الخلفية: `GET /health`، واجهة Swagger على `/api/docs`، GraphQL playground على
`/graphql`، WebSocket `ping`→`pong` على namespace باسم `/realtime`، ومسارات `/auth/*`
(تسجيل الدخول، التحديث، الخروج، استعادة كلمة المرور، بيانات المستخدم الحالي).

## ملاحظات حول الأمان (Auth)

- التوكنات القصيرة (Access tokens) عبارة عن JWT ويُحتفظ بها **في الذاكرة فقط** على العميل
  — أبدًا في `localStorage`.
- توكنات التحديث (Refresh tokens) غير شفافة، تُخزَّن مُجزّأة (hashed)، **وتُدوَّر عند كل
  استخدام**. تقديم توكن تم تدويره مسبقًا يُعامَل كسرقة ويُلغي كل جلسات المستخدم.
- رموز استعادة كلمة المرور (OTP) تُولَّد وتُتحقق منها فعليًا، لكن **التسليم في بيئة
  التطوير عبارة عن Stub** يطبع الرمز في سجلات الخادم — لا مزوّد SMS/بريد حقيقي مُهيّأ بعد
  محليًا.

## إعادة ضبط قاعدة البيانات

`prisma migrate reset` يطبّق الترحيلات (migrations) فقط ولا يشغّل البذر (seed)، والبيانات
التجريبية موجودة في سكربت منفصل. أمر واحد يقوم بالاثنين:

```bash
cd backend && pnpm db:reset      # ترحيلات + أدوار/مستخدمون + بيانات تجريبية
cd backend && pnpm db:demo       # بيانات تجريبية فقط، على قاعدة بيانات موجودة
```

## دورة التشغيل الكاملة (اختبار شامل)

`scripts/cycle-check.mjs` يُنفّذ سيناريو كامل على خادم يعمل فعليًا: تسجيل عميل جديد، حجز
معاينة وتنفيذها، الاتفاق على خطة معالجة، عرض سعر، تحويله إلى عقد، توليد جدول الزيارات،
تعيين وبدء زيارة كفني، تسجيل المواد المستخدمة وتوقيع، مراجعة المشرف، إصدار تقرير الخدمة،
الفوترة، التحصيل، والتأكد من حجز الزيارة التالية تلقائيًا.

```bash
cd backend && pnpm cycle:check
```

## الاختبارات

```bash
cd backend  && pnpm test                                      # اختبارات الوحدة والعقود
cd frontend && EXPOSE_TESTING_API=1 pnpm exec playwright test  # يتطلب تشغيل الخلفية
```

## النشر إلى الإنتاج (Docker)

```bash
cp .env.example .env   # واملأ القيم الفعلية للإنتاج
docker compose -f compose.prod.yml up -d --build
```

تأكد من ضبط `JWT_ACCESS_SECRET`, `STORAGE_DRIVER=s3` (عند أكثر من نسخة)، و `MAIL_HOST`
بمزوّد بريد حقيقي قبل أي نشر فعلي.

## لم يُنجز بعد

- **لا يوجد نشر فعلي حتى الآن.** `compose.prod.yml` وملفات Dockerfile مكتوبة لكن لم تُشغَّل
  في أي بيئة إنتاج بعد.
- **الإبلاغ عن الأخطاء غير مفعّل.** فلتر الأخطاء 5xx موصول لكن لا يوجد `SENTRY_DSN`، فلا
  يُرسَل شيء إلى أي مكان.
- **جميع الحسابات المزروعة تشترك بكلمة مرور واحدة.** مناسب للتطوير فقط؛ يجب ألا تصل إلى أي
  نشر حقيقي.

## خارطة الطريق

1. ~~البنية الأساسية~~ — التصميم، دعم اللغتين، نظام التصميم، ربط المكدس التقني.
2. ~~المصادقة~~ — JWT access/refresh، حراسة RBAC، Audit log، OTP والحد من المحاولات عبر Redis.
3. ~~النطاق الأساسي~~ — عملاء ← مواقع ← معاينات ← تقييم مخاطر ← عروض أسعار ← عقود.
4. ~~الجدولة، أوامر العمل، تدفق العمل الميداني.~~
5. ~~المواد/المبيدات، المخازن، المعدات/المركبات.~~
6. ~~الشكاوى/الجودة، الفوترة/التحصيل.~~
7. ~~التقارير، تجميع لوحة التحكم~~ — تنبيهات التجديد وانتهاء صلاحية المخزون تظهر في لوحة
   التحكم، لكن لا يوجد بعد إرسال تلقائي لها.

---

<p align="center">صُنع بـ ❤️ لإدارة عمليات مكافحة الآفات — IPCMS © 2026</p>
