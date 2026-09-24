# النشر على استضافة مشتركة (Node.js + MariaDB)

هذا الدليل لاستضافة تدعم تشغيل تطبيقات Node.js (مثل ميزة **Setup Node.js App** في
cPanel، المتوفرة على Hostinger وأغلب استضافات cPanel الحديثة) مع قاعدة بيانات
MariaDB — وهو الإعداد القياسي على هذا النوع من الاستضافات المشتركة.

> استضافة PHP تقليدية بلا Node.js **لا يمكنها تشغيل IPCMS إطلاقًا** — الواجهة
> الأمامية (Next.js) والخلفية (NestJS) كلاهما تطبيقا Node.js، ولا بديل PHP لهما
> في هذا المستودع.

## الفكرة العامة

يُنشر التطبيق كتطبيقَي Node.js **منفصلين** داخل لوحة التحكم، لأن كل تطبيق Node
في cPanel يحصل على منفذ (port) ومسار خاص به:

| التطبيق | المسار المقترح | ماذا يشغّل |
| --- | --- | --- |
| **الخلفية (API)** | `api.yourdomain.com` (نطاق فرعي) | `backend/dist/src/main.js` |
| **الواجهة الأمامية** | `yourdomain.com` (النطاق الرئيسي) | خادم Next.js (`next start`) |

النطاق الفرعي للـ API ضروري: الواجهة الأمامية تتحدث مع الخلفية عبر إعادة توجيه
من نفس الأصل (`BACKEND_ORIGIN`) حتى تبقى كوكيز الجلسة "أولى الطرف" — راجع
التعليق في `frontend/next.config.ts`.

## الخطوة 1 — قاعدة بيانات MariaDB

من لوحة تحكم الاستضافة (MySQL® Databases في cPanel):

1. أنشئ قاعدة بيانات، مثلًا `youracc_ipcms`.
2. أنشئ مستخدمًا وامنحه كل الصلاحيات (`ALL PRIVILEGES`) على تلك القاعدة.
3. اجمع البيانات في رابط اتصال بالصيغة:

   ```
   mysql://USERNAME:PASSWORD@localhost:3306/DATABASE_NAME
   ```

## الخطوة 2 — رفع الكود

```bash
git clone https://github.com/idiibigu/ipcms.git
cd ipcms
```

ارفع مجلد `backend/` إلى مسار تطبيق الـ API، ومجلد `frontend/` إلى مسار تطبيق
الواجهة (عبر Git، FTP، أو File Manager — حسب ما تدعمه استضافتك).

## الخطوة 3 — تطبيق الـ API (Backend)

في **Setup Node.js App**:

- **Application root**: مجلد `backend`
- **Application URL**: `api.yourdomain.com`
- **Application startup file**: `dist/src/main.js`
- **Node.js version**: 22.x

بعد إنشاء التطبيق، من الطرفية التي توفرها الاستضافة (أو "Run NPM Install" في
الواجهة):

```bash
# داخل مجلد backend، بعد تفعيل بيئة Node التي أنشأتها اللوحة
npm install --production=false   # يحتاج devDependencies لبناء TypeScript
npx prisma generate
npx prisma migrate deploy         # ينشئ كل الجداول على MariaDB
npm run build                     # nest build → dist/
```

عيّن متغيرات البيئة من واجهة "Setup Node.js App" (قسم Environment Variables):

| المتغير | القيمة |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | المنفذ الذي حددته اللوحة (تُمرَّره اللوحة تلقائيًا عادة) |
| `DATABASE_URL` | `mysql://USER:PASS@localhost:3306/DB_NAME` |
| `JWT_ACCESS_SECRET` | قيمة عشوائية طويلة — انظر الأمر أدناه |
| `CORS_ORIGIN` | `https://yourdomain.com` |
| `STORAGE_DRIVER` | `local` (أبسط خيار على استضافة مشتركة) |
| `STORAGE_PUBLIC_URL` | `https://api.yourdomain.com` |
| `MAIL_HOST` / `MAIL_PORT` / `MAIL_USER` / `MAIL_PASSWORD` | بيانات SMTP التي توفرها الاستضافة عادة (Zoho/cPanel Mail) |
| `SENTRY_DSN` | اختياري — لتفعيل تتبع الأخطاء |
| `CRON_SECRET` | اختياري — يفعّل `POST /stock-alerts/sweep` لمهمة Cron (انظر أدناه) |
| `APP_URL` | اختياري — رابط الواجهة الذي يظهر في ملخص تنبيهات المخزون بالبريد |

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

> **ملاحظة تخزين**: `STORAGE_DRIVER=local` يكتب الصور داخل مجلد التطبيق نفسه،
> وهو مناسب لاستضافة بمثيل واحد (الحالة المعتادة على استضافة مشتركة). إن كانت
> الاستضافة تعيد تدوير المجلد عند كل نشر، بدّل إلى `s3` مع أي تخزين متوافق
> (Cloudflare R2 اقتصادي وشائع لهذه الحالة).

ثم **Restart** لتطبيق الـ API من لوحة التحكم.

> **تنبيهات المخزون (§11)**: لا يوجد مُجدوِل داخل التطبيق. تُفحص التنبيهات بعد
> كل حركة مخزون، وتُراجَع حالات الصلاحية مرة كل ساعة على الأكثر عند استخدام
> النظام (جرس الإشعارات). لضمان الفحص وإرسال الملخص اليومي حتى دون زوار، أضف
> مهمة في **Cron Jobs** بلوحة cPanel كل ساعة:
>
> ```bash
> curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://api.yourdomain.com/stock-alerts/sweep
> ```
>
> الإشعارات الفورية (WebSocket) تعمل مع مثيل واحد للتطبيق؛ مع عدة مثيلات يبقى
> الجرس محدَّثاً بالاستطلاع كل 30 ثانية.

## الخطوة 4 — تطبيق الواجهة (Frontend)

في **Setup Node.js App** ثانية:

- **Application root**: مجلد `frontend`
- **Application URL**: `yourdomain.com`
- **Application startup file**: `node_modules/next/dist/bin/next` مع الوسيط `start`
  (أو استخدم سكربت `npm start` إن كانت اللوحة تدعم تحديد أمر التشغيل مباشرة)
- **Node.js version**: 22.x

```bash
npm install --production=false
npm run build
```

متغيرات البيئة:

| المتغير | القيمة |
| --- | --- |
| `NODE_ENV` | `production` |
| `BACKEND_ORIGIN` | `https://api.yourdomain.com` (يُحدَّد وقت البناء — أعد البناء إن غيّرته) |
| `NEXT_PUBLIC_API_URL` | `https://yourdomain.com` (نفس نطاق الواجهة، لأن كل الاستدعاءات تمر عبر الوكيل) |

## الخطوة 5 — الإعداد الأول (Setup Wizard)

افتح `https://yourdomain.com` — بما أنه لا توجد بيانات شركة أو حساب مدير بعد،
سيوجّهك التطبيق تلقائيًا إلى **معالج الإعداد الأول** (`/setup`):

1. **بيانات الشركة**: الاسم (عربي/إنجليزي)، الرقم الضريبي، الهاتف، العنوان،
   العملة.
2. **حساب المدير**: الاسم، البريد الإلكتروني، كلمة مرور (8 أحرف على الأقل) —
   يحصل هذا الحساب على صلاحيات الإدارة العليا الكاملة.

بعد الإنهاء، سجّل الدخول بالحساب الذي أنشأته. لا يمكن تشغيل المعالج مرة أخرى —
يرفضه الخادم بمجرد وجود صف `CompanySettings` في قاعدة البيانات.

## استكشاف الأخطاء

| العرض | السبب المرجّح |
| --- | --- |
| بناء الواجهة يفشل بخطأ `BACKEND_ORIGIN is not set` | لم يُعيَّن هذا المتغير وقت `npm run build` — يجب ضبطه **قبل** البناء لأنه قيمة زمن-بناء. |
| الواجهة تعمل لكن تسجيل الدخول يفشل دائمًا | تأكد أن `CORS_ORIGIN` في الخلفية يطابق نطاق الواجهة بالضبط (بروتوكول HTTPS ضمنًا). |
| `/setup` يظهر دائمًا حتى بعد إكمال المعالج | `DATABASE_URL` للواجهة الخلفية غير متصل بنفس القاعدة التي كُتب فيها — تحقق من القيمة في كلا التطبيقين إن استُخدمت أكثر من قاعدة بيانات بالخطأ. |
| الصور المرفوعة تختفي بعد كل نشر | `STORAGE_DRIVER=local` على استضافة تمسح مجلد التطبيق عند كل نشر — بدّل إلى `s3`. |
