"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  addCustomerContact,
  getCustomer,
  removeCustomerContact,
  updateCustomer,
  updateCustomerContact,
  type CustomerContact,
  type CustomerRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { OfficialPdfButton } from "@/components/reports/official-pdf-button";

const CUSTOMER_TYPES = ["RESIDENTIAL", "COMMERCIAL", "INDUSTRIAL", "GOVERNMENT", "HOSPITALITY", "HEALTHCARE", "EDUCATION", "FOOD_SERVICE"];

export function CustomerFileDialog({ customer, onClose }: { customer: CustomerRow; onClose: () => void }) {
  const t = useTranslations("customers.file");
  const tType = useTranslations("customerType");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const mayManage = can(user, "customers.write");
  const queryClient = useQueryClient();
  const detail = useQuery({ queryKey: ["customer", customer.id], queryFn: () => getCustomer(customer.id) });
  const [nameDraft, setName] = useState<string | null>(null);
  const [typeDraft, setType] = useState<string | null>(null);
  const [taxNumberDraft, setTaxNumber] = useState<string | null>(null);
  const [notesDraft, setNotes] = useState<string | null>(null);
  const [editingContact, setEditingContact] = useState<CustomerContact | null>(null);
  const [contactName, setContactName] = useState("");
  const [contactRole, setContactRole] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);

  const name = nameDraft ?? detail.data?.name ?? customer.name;
  const type = typeDraft ?? detail.data?.type ?? customer.type;
  const taxNumber = taxNumberDraft ?? detail.data?.taxNumber ?? "";
  const notes = notesDraft ?? detail.data?.notes ?? "";

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["customer", customer.id] }),
      queryClient.invalidateQueries({ queryKey: ["customers"] }),
    ]);
  }

  const saveCustomer = useMutation({
    mutationFn: () => updateCustomer(customer.id, { name, type, taxNumber: taxNumber || undefined, notes: notes || undefined }),
    onSuccess: refresh,
  });
  const saveContact = useMutation({
    mutationFn: () => {
      const input = { name: contactName, role: contactRole || undefined, phone, email: email || undefined, isPrimary };
      return editingContact
        ? updateCustomerContact(customer.id, editingContact.id, input)
        : addCustomerContact(customer.id, input);
    },
    onSuccess: async () => { await refresh(); resetContact(); },
  });
  const remove = useMutation({ mutationFn: (contactId: string) => removeCustomerContact(customer.id, contactId), onSuccess: refresh });

  function resetContact() {
    setEditingContact(null);
    setContactName("");
    setContactRole("");
    setPhone("");
    setEmail("");
    setIsPrimary(false);
  }

  function editContact(contact: CustomerContact) {
    setEditingContact(contact);
    setContactName(contact.name);
    setContactRole(contact.role ?? "");
    setPhone(contact.phone);
    setEmail(contact.email ?? "");
    setIsPrimary(contact.isPrimary);
  }

  const contacts = detail.data?.contacts ?? [];
  const error = saveCustomer.isError || saveContact.isError || remove.isError;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{customer.code} — {customer.name}</DialogDescription></DialogHeader>

        {detail.isLoading ? <div className="h-40 animate-pulse rounded-lg bg-muted" /> : <>
          <section className="grid gap-3 rounded-lg border p-3">
            <h3 className="font-medium">{t("details")}</h3>
            <div className="grid gap-3 sm:grid-cols-2"><Field label={t("name")}><Input value={name} disabled={!mayManage} onChange={(event) => setName(event.target.value)} /></Field><Field label={t("type")}><Select value={type} disabled={!mayManage} onValueChange={setType}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{CUSTOMER_TYPES.map((value) => <SelectItem key={value} value={value}>{tType(value)}</SelectItem>)}</SelectContent></Select></Field></div>
            <Field label={t("taxNumber")}><Input value={taxNumber} disabled={!mayManage} onChange={(event) => setTaxNumber(event.target.value)} /></Field>
            <Field label={t("notes")}><Textarea value={notes} disabled={!mayManage} onChange={(event) => setNotes(event.target.value)} /></Field>
            {mayManage ? <Button type="button" className="justify-self-start" disabled={!name.trim() || saveCustomer.isPending} onClick={() => saveCustomer.mutate()}>{t("saveDetails")}</Button> : null}
          </section>

          <section className="grid gap-3 rounded-lg border p-3">
            <h3 className="font-medium">{t("contacts")}</h3>
            {contacts.length ? <div className="grid gap-2">{contacts.map((contact) => <div key={contact.id} className="flex min-w-0 items-center gap-3 rounded-lg bg-muted/40 p-3"><div className="min-w-0 flex-1"><p className="truncate font-medium">{contact.name}{contact.isPrimary ? ` · ${t("primary")}` : ""}</p><p className="truncate text-xs text-muted-foreground" dir="ltr">{contact.phone}{contact.email ? ` · ${contact.email}` : ""}</p></div>{mayManage ? <div className="flex shrink-0 gap-1"><Button type="button" variant="ghost" size="icon" aria-label={t("editContact")} onClick={() => editContact(contact)}><Pencil className="size-4" /></Button><Button type="button" variant="ghost" size="icon" aria-label={t("removeContact")} onClick={() => remove.mutate(contact.id)}><Trash2 className="size-4" /></Button></div> : null}</div>)}</div> : <p className="text-sm text-muted-foreground">{t("noContacts")}</p>}

            {mayManage ? <form className="grid gap-3 rounded-lg bg-muted/40 p-3" onSubmit={(event) => { event.preventDefault(); if (contactName && phone) saveContact.mutate(); }}>
              <div className="flex items-center justify-between gap-3"><h4 className="font-medium">{editingContact ? t("editContact") : t("addContact")}</h4>{editingContact ? <Button type="button" size="sm" variant="ghost" onClick={resetContact}>{tForms("cancel")}</Button> : null}</div>
              <div className="grid gap-3 sm:grid-cols-2"><Field label={t("contactName")}><Input value={contactName} onChange={(event) => setContactName(event.target.value)} /></Field><Field label={t("contactRole")}><Input value={contactRole} onChange={(event) => setContactRole(event.target.value)} /></Field></div>
              <div className="grid gap-3 sm:grid-cols-2"><Field label={t("phone")}><Input type="tel" dir="ltr" value={phone} onChange={(event) => setPhone(event.target.value)} /></Field><Field label={t("email")}><Input type="email" dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} /></Field></div>
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={isPrimary} onChange={(event) => setIsPrimary(event.target.checked)} />{t("makePrimary")}</label>
              <Button type="submit" className="justify-self-start" disabled={!contactName || phone.length < 6 || saveContact.isPending}><Plus className="size-4" />{editingContact ? t("updateContact") : t("addContact")}</Button>
            </form> : null}
          </section>
        </>}

        {error ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}
        <DialogFooter>
          {detail.data ? (
            <OfficialPdfButton
              filename={`customer-${detail.data.code}`}
              payload={{
                title: `${t("title")} — ${detail.data.name}`,
                subtitle: detail.data.code,
                summary: [
                  { label: t("name"), value: detail.data.name },
                  { label: t("type"), value: tType(detail.data.type) },
                  { label: t("taxNumber"), value: detail.data.taxNumber ?? "—" },
                ],
                columns: [
                  { key: "name", label: t("contactName"), width: 1.4 },
                  { key: "role", label: t("contactRole") },
                  { key: "phone", label: t("phone") },
                  { key: "email", label: t("email"), width: 1.6 },
                  { key: "primary", label: t("primary"), width: 0.7 },
                ],
                rows: detail.data.contacts.map((c) => ({
                  name: c.name,
                  role: c.role,
                  phone: c.phone,
                  email: c.email,
                  primary: c.isPrimary ? t("primary") : "",
                })),
                sections: detail.data.notes ? [{ title: t("notes"), body: detail.data.notes }] : [],
              }}
            />
          ) : null}
          <Button type="button" variant="outline" onClick={onClose}>{tForms("close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
