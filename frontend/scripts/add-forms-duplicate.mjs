import { readFileSync, writeFileSync } from "node:fs";
const add = { en: "That code is already used by another record.", ar: "هذا الكود مستخدم في سجل آخر." };
for (const lang of ["en", "ar"]) {
  const file = new URL(`../messages/${lang}.json`, import.meta.url);
  const json = JSON.parse(readFileSync(file, "utf8"));
  json.forms.duplicate = add[lang];
  writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
}