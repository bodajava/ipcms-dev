// One-off: strings for issuing a draft invoice and reversing payments.
import { readFileSync, writeFileSync } from "node:fs";

const add = {
  en: {
    issueAction: "Issue",
    reverseAction: "Reverse payment",
    reverse: {
      title: "Reverse payments on {reference}",
      description: "Choose the payment to take back and say why. Its journal entry is reversed; afterwards the invoice can be cancelled if nothing is left paid.",
      reason: "Reason",
      action: "Reverse this payment",
      none: "No payments to reverse.",
      validation: { reason: "Say why, in a few words." },
    },
  },
  ar: {
    issueAction: "إصدار",
    reverseAction: "عكس دفعة",
    reverse: {
      title: "عكس دفعات {reference}",
      description: "اختر الدفعة المراد التراجع عنها واذكر السبب. يُعكس قيدها المحاسبي، وبعدها يمكن إلغاء الفاتورة إذا لم يبقَ عليها مدفوع.",
      reason: "السبب",
      action: "عكس هذه الدفعة",
      none: "لا توجد دفعات لعكسها.",
      validation: { reason: "اذكر السبب في كلمات قليلة." },
    },
  },
};

for (const lang of ["en", "ar"]) {
  const file = new URL(`../messages/${lang}.json`, import.meta.url);
  const json = JSON.parse(readFileSync(file, "utf8"));
  Object.assign(json.invoices, add[lang]);
  writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
}
