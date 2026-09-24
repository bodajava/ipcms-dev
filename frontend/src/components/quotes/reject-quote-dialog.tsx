"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { rejectQuote } from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Textarea } from "@/components/ui/textarea";

/** Close a draft or sent quote as rejected, with the customer's reason. */
export function RejectQuoteDialog({
  quote,
  onClose,
}: {
  quote: { id: string; reference: string };
  onClose: () => void;
}) {
  const t = useTranslations("quotes.reject");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");

  const mutation = useMutation({
    mutationFn: () => rejectQuote(quote.id, reason.trim()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["quotes"] });
      queryClient.invalidateQueries({ queryKey: ["quote", quote.id] });
      onClose();
    },
  });

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      triggerLabel=""
      title={t("title")}
      description={t("description", { reference: quote.reference })}
      isPending={mutation.isPending}
      errorMessage={mutation.isError ? tForms("error") : null}
      onSubmit={() => mutation.mutate()}
    >
      <Field label={t("reason")}>
        <Textarea
          value={reason}
          maxLength={2000}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </FormDialog>
  );
}
