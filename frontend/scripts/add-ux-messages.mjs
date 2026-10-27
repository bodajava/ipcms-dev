// One-off: strings for the loading splash and the notification opt-in.
import { readFileSync, writeFileSync } from "node:fs";

const add = {
  en: { app: { loading: "Loading…" }, notifications: { open: "Open", enable: "Enable", enableHint: "Get alerts on this device." } },
  ar: { app: { loading: "جارٍ التحميل…" }, notifications: { open: "فتح", enable: "تفعيل", enableHint: "استلم التنبيهات على هذا الجهاز." } },
};

for (const lang of ["en", "ar"]) {
  const file = new URL(`../messages/${lang}.json`, import.meta.url);
  const json = JSON.parse(readFileSync(file, "utf8"));
  Object.assign(json.app, add[lang].app);
  Object.assign(json.notifications, add[lang].notifications);
  writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
}
