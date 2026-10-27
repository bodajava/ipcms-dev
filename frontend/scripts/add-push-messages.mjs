// One-off: string for the Web Push opt-in confirmation.
import { readFileSync, writeFileSync } from "node:fs";

const add = { en: "Push alerts are on for this device.", ar: "تم تفعيل التنبيهات على هذا الجهاز." };

for (const lang of ["en", "ar"]) {
  const file = new URL(`../messages/${lang}.json`, import.meta.url);
  const json = JSON.parse(readFileSync(file, "utf8"));
  json.notifications.pushEnabled = add[lang];
  writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
}
