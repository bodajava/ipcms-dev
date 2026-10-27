// One-off: adds the sign-in, forgot-password and PWA strings to both message files.
import { readFileSync, writeFileSync } from "node:fs";

const add = {
  en: {
    login: {
      showPassword: "Show password",
      hidePassword: "Hide password",
      capsLock: "Caps Lock is on.",
      forgot: "Forgot password?",
    },
    forgot: {
      title: "Reset your password",
      requestHelp: "Enter your email and we will send you a 6-digit code.",
      confirmHelp: "Enter the code we emailed you and choose a new password.",
      doneHelp: "Your password was changed. Sign in with the new one.",
      email: "Email",
      code: "6-digit code",
      newPassword: "New password",
      sendCode: "Send code",
      reset: "Change password",
      close: "Close",
      rateLimited: "Too many attempts. Please wait a few minutes.",
      badCode: "The code is wrong or has expired.",
      tooShort: "Use at least {count} characters.",
      error: "Something went wrong. Please try again.",
    },
    pwa: {
      install: "Install the app",
      iosHint: "To install: tap Share, then Add to Home Screen.",
    },
  },
  ar: {
    login: {
      showPassword: "إظهار كلمة المرور",
      hidePassword: "إخفاء كلمة المرور",
      capsLock: "زر Caps Lock مفعّل.",
      forgot: "نسيت كلمة المرور؟",
    },
    forgot: {
      title: "إعادة تعيين كلمة المرور",
      requestHelp: "أدخل بريدك الإلكتروني وسنرسل لك رمزًا من 6 أرقام.",
      confirmHelp: "أدخل الرمز الذي وصلك بالبريد واختر كلمة مرور جديدة.",
      doneHelp: "تم تغيير كلمة المرور. سجّل الدخول بالكلمة الجديدة.",
      email: "البريد الإلكتروني",
      code: "الرمز المكوّن من 6 أرقام",
      newPassword: "كلمة المرور الجديدة",
      sendCode: "إرسال الرمز",
      reset: "تغيير كلمة المرور",
      close: "إغلاق",
      rateLimited: "محاولات كثيرة جدًا. انتظر بضع دقائق.",
      badCode: "الرمز غير صحيح أو انتهت صلاحيته.",
      tooShort: "استخدم {count} أحرف على الأقل.",
      error: "حدث خطأ ما. حاول مرة أخرى.",
    },
    pwa: {
      install: "ثبّت التطبيق",
      iosHint: "للتثبيت: اضغط مشاركة ثم «إضافة إلى الشاشة الرئيسية».",
    },
  },
};

for (const lang of ["en", "ar"]) {
  const file = new URL(`../messages/${lang}.json`, import.meta.url);
  const json = JSON.parse(readFileSync(file, "utf8"));
  Object.assign(json.auth.login, add[lang].login);
  json.auth.forgot = add[lang].forgot;
  json.pwa = add[lang].pwa;
  writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
}
