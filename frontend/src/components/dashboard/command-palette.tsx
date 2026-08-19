"use client";

import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { search, type SearchHit } from "@/lib/api";
import { useRouter } from "@/i18n/navigation";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/**
 * Jump to anything from the keyboard.
 *
 * Sixteen sections and several thousand records make clicking through the
 * sidebar the slowest way to reach a known invoice. This is the fast path:
 * ⌘K anywhere, type a reference or a customer, hit enter.
 *
 * There are no per-record pages in this app, so a hit opens the list it
 * belongs to rather than pretending to deep-link. What the search returns is
 * already limited to what the signed-in role may open — the server decides
 * that, not this component.
 */

// Where each result group lives. Keys match the `group` the API returns.
const ROUTES: Record<string, string> = {
  customers: "/customers",
  sites: "/sites",
  workOrders: "/work-orders",
  complaints: "/complaints",
  invoices: "/invoices",
  products: "/inventory",
};

// Straight navigation, always available and always first: most of the time
// the thing wanted is a section, not a record.
const DESTINATIONS = [
  { key: "dashboard", href: "/" },
  { key: "customers", href: "/customers" },
  { key: "sites", href: "/sites" },
  { key: "inspections", href: "/inspections" },
  { key: "quotes", href: "/quotes" },
  { key: "contracts", href: "/contracts" },
  { key: "schedule", href: "/schedule" },
  { key: "workOrders", href: "/work-orders" },
  { key: "projects", href: "/projects" },
  { key: "inventory", href: "/inventory" },
  { key: "assets", href: "/assets" },
  { key: "teams", href: "/teams" },
  { key: "complaints", href: "/complaints" },
  { key: "invoices", href: "/invoices" },
  { key: "reports", href: "/reports" },
] as const;

type Row =
  | { kind: "nav"; id: string; label: string; href: string }
  | { kind: "hit"; id: string; label: string; detail: string | null; href: string; group: string };

export function CommandPalette() {
  const t = useTranslations("search");
  const tNav = useTranslations("nav");
  const locale = useLocale();
  const router = useRouter();

  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [active, setActive] = useState(0);
  const [debounced, setDebounced] = useState("");
  const listRef = useRef<HTMLUListElement>(null);

  // ⌘K / Ctrl+K from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Typing is faster than the network; only the pause is worth a request.
  useEffect(() => {
    const id = setTimeout(() => setDebounced(term.trim()), 180);
    return () => clearTimeout(id);
  }, [term]);

  const { data: hits, isFetching } = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => search(debounced),
    enabled: open && debounced.length >= 2,
    staleTime: 30_000,
  });

  const rows = useMemo<Row[]>(() => {
    const needle = term.trim().toLowerCase();
    const nav: Row[] = DESTINATIONS.filter((d) =>
      needle ? tNav(d.key).toLowerCase().includes(needle) : true,
    ).map((d) => ({
      kind: "nav",
      id: `nav:${d.key}`,
      label: tNav(d.key),
      href: d.href,
    }));

    const found: Row[] = (hits ?? [])
      .filter((h: SearchHit) => ROUTES[h.group])
      .map((h: SearchHit) => ({
        kind: "hit",
        id: `${h.group}:${h.id}`,
        label: h.label,
        detail: h.detail,
        href: ROUTES[h.group],
        group: h.group,
      }));

    return [...nav, ...found];
  }, [hits, term, tNav]);

  // Clamped during render rather than reset from an effect: a shrinking
  // result list must never leave the highlight past the end, and doing it
  // here cannot cascade renders.
  const activeIndex = rows.length === 0 ? 0 : Math.min(active, rows.length - 1);

  const go = useCallback(
    (row: Row) => {
      setOpen(false);
      setTerm("");
      router.push(row.href);
    },
    [router],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((activeIndex + 1) % Math.max(rows.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((activeIndex - 1 + rows.length) % Math.max(rows.length, 1));
    } else if (e.key === "Enter" && rows[activeIndex]) {
      e.preventDefault();
      go(rows[activeIndex]);
    }
  };

  // Keeps the highlighted row on screen when arrowing past the fold.
  useEffect(() => {
    listRef.current?.children[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("open")}
        className="flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <Search className="size-3.5" />
        <span className="hidden sm:inline">{t("placeholder")}</span>
        {/* The shortcut is only worth showing where there is a keyboard. */}
        <kbd className="hidden rounded border bg-muted px-1 font-mono text-[10px] sm:inline">
          {locale === "ar" ? "K ⌘" : "⌘K"}
        </kbd>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="top-[12%] max-h-[70vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
          showCloseButton={false}
        >
          <DialogTitle className="sr-only">{t("title")}</DialogTitle>

          <div className="flex items-center gap-2 border-b px-4">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder={t("placeholder")}
              aria-label={t("placeholder")}
              className="w-full bg-transparent py-3.5 text-sm outline-none placeholder:text-muted-foreground"
            />
            {isFetching && (
              <span className="size-3 shrink-0 animate-spin rounded-full border-2 border-muted border-t-primary" />
            )}
          </div>

          {rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {debounced.length >= 2 ? t("empty", { term: debounced }) : t("hint")}
            </p>
          ) : (
            <ul ref={listRef} className="max-h-[52vh] overflow-y-auto py-1.5">
              {rows.map((row, i) => (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => go(row)}
                    onMouseEnter={() => setActive(i)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-2 text-start text-sm transition-colors ${
                      i === activeIndex ? "bg-accent text-accent-foreground" : ""
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{row.label}</span>
                      {row.kind === "hit" && row.detail && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {row.detail}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
                      {row.kind === "nav" ? t("groups.goTo") : t(`groups.${row.group}`)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
