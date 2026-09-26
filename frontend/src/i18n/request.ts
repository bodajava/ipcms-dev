import { getRequestConfig } from "next-intl/server";
import { hasLocale } from "next-intl";
import { routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
    // Plain "ar" formats numbers with Latin digits under current CLDR, while
    // money and dates across the app use Arabic-Indic ones (ar-EG). Arabic
    // messages that count things ask for these by name ({n, number, arab}),
    // so a plural reads "بعد ١٨ يومًا", not "بعد 18 يومًا".
    formats: {
      number: {
        arab: { numberingSystem: "arab" },
        year: { numberingSystem: "arab", useGrouping: false },
      },
    },
  };
});
