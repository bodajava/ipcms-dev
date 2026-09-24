"use client";

import { QuoteFormDialog } from "@/components/quotes/quote-form-dialog";

/** The "New quote" button; the form itself lives in components/quotes. */
export function NewQuoteDialog({ onSaved }: { onSaved?: (id: string) => void } = {}) {
  return <QuoteFormDialog mode="create" onSaved={onSaved} />;
}
