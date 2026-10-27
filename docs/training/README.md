# دليل التدريب الشامل لنظام IPCMS (عربي)

| الملف | الوصف |
|---|---|
| `training-manual-ar.html` | الدليل الكامل (RTL، طباعة A4، فهرس بروابط، أرقام صفحات) — الصور بروابط نسبية من `images/` والخط من `../../frontend/public/fonts` |
| `training-manual-ar.pdf` | نسخة PDF (239 صفحة) |
| `images/` | 220 لقطة شاشة JPEG (مرقمة بدوائر حمراء) بأسماء مرتبة مثل `09-quotes-03-new-lines.jpg` |
| `exercises-and-answers-ar.md` | كل التمارين وأجوبتها وأسئلة المراجعة (للطباعة) |
| `trainer-slides-outline-ar.md` | مخطط شرائح المدرب جلسة بجلسة |
| `known-issues.md` | الأخطاء والملاحظات المكتشفة أثناء التوثيق |
| `tools/` | سكربتات الالتقاط والبناء (مسارات نسبية لـ `__dirname`؛ `IPCMS_BASE` و`CHROME_PATH` متغيرات بيئة اختيارية) |

## كيف أُنتج
1. **الالتقاط:** سكربتات Playwright (`tools/lib.cjs` + `c*.cjs`) تستخدم Chrome المثبت على النظام، تسجّل الدخول من صفحة الدخول على `http://127.0.0.1:8080/ar/login/` وتتنقل بالقائمة الجانبية (الجلسة في الذاكرة)، وتنفّذ كل سير عمل فعليًا ثم تحقن دوائر ترقيم حمراء وإطارات فوق عناصر حقيقية (`callouts()` في `lib.cjs`) قبل أخذ اللقطة (1440×900 للحاسوب، 390×844 مضاعفة للهاتف). بعدها حُوِّلت إلى JPEG جودة 85 (`tojpg.cjs`).
2. **المحتوى:** بيانات الفصول في `tools/chap-a.cjs` و`chap-b.cjs` و`chap-c.cjs` (غرض، صلاحيات، خطوات، أخطاء، تمرين، اختبار)، والمقدمة والملحقات ودليلا المسؤول والمدرب في `front.cjs` و`build.cjs`، والتنسيق والطباعة في `engine.cjs`.
3. **البناء:** `node build.cjs` ينتج HTML وملفي الـ md. ثم `node pdf.cjs` (Playwright `page.pdf`) ينتج PDF، و`node pagenums.cjs` يستخرج أرقام صفحات الفصول (علامات `CHMK<n>X` مخفية) إلى `pages.json` ثم يُعاد `build.cjs` و`pdf.cjs` لإدراج أرقام الصفحات في الفهرس.

## إعادة التوليد
من مجلد `tools/`: `node build.cjs` (HTML وملفا md) ثم `node pdf.cjs` ثم `node pagenums.cjs` ثم `node build.cjs` و`node pdf.cjs` ليظهر ترقيم الفهرس. السكربتات `c*.cjs` و`q*.cjs` للالتقاط (تعمل على النظام المحلي `127.0.0.1:8080` ببيانات التجربة، وكلمة المرور `ChangeMe123!` للتجربة فقط) وتنشئ بيانات؛ ثم `node tojpg.cjs` يحوّل PNG إلى JPEG. يحتاج `playwright-core` من `frontend/node_modules/.pnpm`.
