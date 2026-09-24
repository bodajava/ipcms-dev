"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Filter, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  getBranches,
  getReferenceTeams,
  getTechnicians,
  type CalendarSource,
} from "@/lib/api";
import type { CalendarView } from "@/lib/calendar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { TYPE_DOT } from "./calendar-item-chip";

export const ALL = "ALL";

export type NewKind = "visit" | "inspection" | "event" | "task";

export interface CalendarFilterState {
  branchId: string;
  teamId: string;
  technicianId: string;
  hidden: CalendarSource[];
  includeCancelled: boolean;
}

export function CalendarToolbar({
  title,
  view,
  onView,
  onPrev,
  onNext,
  onToday,
  filters,
  onFilters,
  sources,
  showPeopleFilters,
  creatable,
  onNew,
}: {
  title: string;
  view: CalendarView;
  onView: (view: CalendarView) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  filters: CalendarFilterState;
  onFilters: (next: CalendarFilterState) => void;
  /** The sources the server lets this user see. */
  sources: CalendarSource[];
  showPeopleFilters: boolean;
  creatable: NewKind[];
  onNew: (kind: NewKind) => void;
}) {
  const t = useTranslations("calendar");
  const locale = useLocale();
  const branches = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: showPeopleFilters });
  const teams = useQuery({ queryKey: ["reference-teams"], queryFn: getReferenceTeams, enabled: showPeopleFilters });
  const technicians = useQuery({ queryKey: ["technicians"], queryFn: getTechnicians, enabled: showPeopleFilters });

  const set = (patch: Partial<CalendarFilterState>) => onFilters({ ...filters, ...patch });

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="icon" aria-label={t("previous")} onClick={onPrev}>
            <ChevronLeft className="size-4 rtl:rotate-180" />
          </Button>
          <Button type="button" variant="outline" onClick={onToday}>
            {t("today")}
          </Button>
          <Button type="button" variant="outline" size="icon" aria-label={t("next")} onClick={onNext}>
            <ChevronRight className="size-4 rtl:rotate-180" />
          </Button>
        </div>
        <h2
          className="order-first min-w-0 basis-full truncate text-lg font-semibold sm:order-none sm:flex-1 sm:basis-auto"
          aria-live="polite"
        >
          {title}
        </h2>
        <div className="flex rounded-lg border p-0.5" role="group" aria-label={t("views.label")}>
          {(["month", "week", "day"] as const).map((v) => (
            <Button
              key={v}
              type="button"
              size="sm"
              variant={view === v ? "default" : "ghost"}
              aria-pressed={view === v}
              onClick={() => onView(v)}
            >
              {t(`views.${v}`)}
            </Button>
          ))}
        </div>
        {creatable.length ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button">
                <Plus className="size-4" /> {t("create.title")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {creatable.map((k) => (
                <DropdownMenuItem key={k} onSelect={() => onNew(k)}>
                  {t(`create.${k}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {showPeopleFilters ? (
          <>
            <div className="w-full min-w-0 sm:w-44">
              <Select value={filters.branchId || ALL} onValueChange={(v) => set({ branchId: v === ALL ? "" : v })}>
                <SelectTrigger className="w-full min-w-0" aria-label={t("filters.branch")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t("filters.allBranches")}</SelectItem>
                  {(branches.data ?? []).map((b) => (
                    <SelectItem key={b.id} value={b.id}>{locale === "ar" ? b.nameAr : b.nameEn}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-full min-w-0 sm:w-44">
              <Select value={filters.teamId || ALL} onValueChange={(v) => set({ teamId: v === ALL ? "" : v })}>
                <SelectTrigger className="w-full min-w-0" aria-label={t("filters.team")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t("filters.allTeams")}</SelectItem>
                  {(teams.data ?? []).map((team) => (
                    <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-full min-w-0 sm:w-48">
              <Select value={filters.technicianId || ALL} onValueChange={(v) => set({ technicianId: v === ALL ? "" : v })}>
                <SelectTrigger className="w-full min-w-0" aria-label={t("filters.technician")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t("filters.allTechnicians")}</SelectItem>
                  {(technicians.data ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.fullName}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline">
              <Filter className="size-4" />
              {t("filters.sources")}
              {filters.hidden.length ? (
                <span className="rounded bg-muted px-1 text-xs tabular-nums">
                  {sources.length - filters.hidden.filter((s) => sources.includes(s)).length}/{sources.length}
                </span>
              ) : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>{t("filters.sources")}</DropdownMenuLabel>
            {sources.map((s) => (
              <DropdownMenuCheckboxItem
                key={s}
                checked={!filters.hidden.includes(s)}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) =>
                  set({ hidden: on ? filters.hidden.filter((h) => h !== s) : [...filters.hidden, s] })
                }
              >
                {t(`sourceFilters.${s}`)}
              </DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={filters.includeCancelled}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(on) => set({ includeCancelled: Boolean(on) })}
            >
              {t("filters.includeCancelled")}
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Legend />
      </div>
    </div>
  );
}

function Legend() {
  const t = useTranslations("calendar");
  const types = ["VISIT", "WORK_ORDER", "INSPECTION", "CONTRACT_RENEWAL", "LEAVE", "CREDENTIAL_EXPIRY", "EVENT", "TASK"] as const;
  return (
    <ul className="hidden flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground lg:flex">
      {types.map((type) => (
        <li key={type} className="flex items-center gap-1">
          <span className={cn("size-2 rounded-full", TYPE_DOT[type])} />
          {t(`sources.${type}`)}
        </li>
      ))}
    </ul>
  );
}

