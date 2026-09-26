/**
 * An NCR's title in the reader's language.
 *
 * An NCR raised automatically from a failed audit item is titled with that
 * item's (English) prompt; the checklist also has it in Arabic, so the
 * register shows whichever the reader reads. A title someone has since
 * edited, or typed by hand, is shown as written.
 */
export function ncrTitle(
  ncr: {
    title: string;
    checklistItem?: { promptEn: string; promptAr: string } | null;
  },
  locale: string,
) {
  const item = ncr.checklistItem;
  if (!item) return ncr.title;
  // The server stores at most 191 characters of the prompt.
  const generated = ncr.title === item.promptEn.slice(0, 191) || ncr.title === item.promptAr.slice(0, 191);
  if (!generated) return ncr.title;
  return (locale === "ar" ? item.promptAr : item.promptEn) || ncr.title;
}
