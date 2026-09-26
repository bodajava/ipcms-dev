import {
  BarChart3,
  BellRing,
  Briefcase,
  Building2,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Contact,
  FileSpreadsheet,
  FileText,
  IdCard,
  KeyRound,
  Landmark,
  LayoutDashboard,
  ListChecks,
  MapPin,
  Megaphone,
  MessageCircleWarning,
  Package,
  Receipt,
  ShieldCheck,
  ShoppingCart,
  Target,
  Truck,
  Users,
  UsersRound,
  Wallet,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { canAny, type PermissionKey } from "@/lib/permissions";
import type { AuthUser } from "@/lib/api";

/**
 * Every section of the app, in sidebar order. The sidebar and the command
 * palette both read this list, and each entry names the permissions that
 * open it (any one is enough), so a user only sees the sections the API will
 * actually serve them.
 *
 * To add a section: add an entry here, a `nav.<key>` label in both message
 * files, and the route under app/[locale]/<href>.
 */
export interface NavItem {
  key: string;
  href: string;
  icon: LucideIcon;
  /** Shown when the user holds at least one of these. */
  anyOf: readonly PermissionKey[];
  /**
   * False for a section everyone can open but nobody should land on after
   * signing in (the calendar), so it does not become every role's home.
   */
  landing?: false;
}

// What opens something on /reports: the reports center's reports and the
// overview's panels. The per-document reports (an inspection's or a job's
// service report, a site's or customer's history, a contract's visits) open
// from their own records, so they do not put an empty "Reports" in a
// technician's sidebar.
const REPORT_KEYS: PermissionKey[] = [
  "reports.materialConsumption",
  "reports.complaints",
  "reports.activity",
  "reports.stockPosition",
  "reports.retreatments",
  "reports.profitability",
  "reports.revenueAndExpenses",
  "reports.deviceActivity",
  "reports.revenueAnalysis",
  "reports.collections",
  "reports.receivablesAging",
  "reports.payablesAging",
  "reports.salesAnalysis",
  "reports.expenseAnalysis",
  "reports.payrollSummary",
  "reports.technicianVisits",
  "reports.pestActivity",
  "reports.stockValuation",
  "reports.stockAlertLog",
  "reports.qualityAudits",
  "reports.attendance",
  "reports.marketingAnalysis",
];

export const NAV_ITEMS: readonly NavItem[] = [
  { key: "dashboard", href: "/", icon: LayoutDashboard, anyOf: ["dashboard.view"] },
  // The pipeline order: lead → customer. Leads come first so the marketing
  // role lands on its pipeline after signing in.
  { key: "leads", href: "/leads", icon: Target, anyOf: ["leads.read"] },
  { key: "marketing", href: "/marketing", icon: Megaphone, anyOf: ["marketing.view"] },
  { key: "customers", href: "/customers", icon: Users, anyOf: ["customers.read"] },
  { key: "sites", href: "/sites", icon: MapPin, anyOf: ["sites.read"] },
  { key: "inspections", href: "/inspections", icon: ClipboardList, anyOf: ["inspections.read"] },
  { key: "quotes", href: "/quotes", icon: FileSpreadsheet, anyOf: ["quotes.read"] },
  { key: "contracts", href: "/contracts", icon: FileText, anyOf: ["contracts.read"] },
  { key: "calendar", href: "/calendar", icon: CalendarDays, anyOf: ["calendar.view"], landing: false },
  { key: "schedule", href: "/schedule", icon: CalendarClock, anyOf: ["visits.list"] },
  { key: "workOrders", href: "/work-orders", icon: Wrench, anyOf: ["workOrders.list"] },
  { key: "projects", href: "/projects", icon: Briefcase, anyOf: ["projects.read"] },
  { key: "branches", href: "/branches", icon: Building2, anyOf: ["branches.read"] },
  { key: "inventory", href: "/inventory", icon: Package, anyOf: ["inventory.read"] },
  { key: "stockAlerts", href: "/stock-alerts", icon: BellRing, anyOf: ["stockAlerts.read"] },
  { key: "purchases", href: "/purchases", icon: ShoppingCart, anyOf: ["procurement.read"] },
  { key: "assets", href: "/assets", icon: Truck, anyOf: ["assets.read"] },
  { key: "teams", href: "/teams", icon: UsersRound, anyOf: ["teams.read"] },
  { key: "staff", href: "/staff", icon: IdCard, anyOf: ["staff.read", "users.read"] },
  { key: "hr", href: "/hr", icon: Contact, anyOf: ["hr.view", "payroll.manage"] },
  { key: "complaints", href: "/complaints", icon: MessageCircleWarning, anyOf: ["complaints.read"] },
  { key: "quality", href: "/quality", icon: ShieldCheck, anyOf: ["quality.read", "quality.audit"] },
  // Corrective actions can be owned by anyone, so everyone gets their list.
  {
    key: "qualityActions",
    href: "/quality/actions",
    icon: ListChecks,
    anyOf: ["quality.ownActions"],
    landing: false,
  },
  {
    key: "finance",
    href: "/finance",
    icon: Landmark,
    anyOf: ["finance.view", "finance.receivables", "finance.payables", "finance.statements"],
  },
  { key: "invoices", href: "/invoices", icon: Receipt, anyOf: ["invoices.read"] },
  // Everyone can submit a claim, so everyone sees their own expenses.
  { key: "expenses", href: "/expenses", icon: Wallet, anyOf: ["expenses.submit", "expenses.read"] },
  { key: "reports", href: "/reports", icon: BarChart3, anyOf: REPORT_KEYS },
  { key: "permissions", href: "/permissions", icon: KeyRound, anyOf: ["permissions.manage"] },
];

type WithPermissions = (Pick<AuthUser, "permissions"> & Partial<Pick<AuthUser, "role">>) | null | undefined;

/** A customer's portal login, which lives in /portal and nowhere else. */
export function isPortalUser(user: WithPermissions): boolean {
  return user?.role === "CUSTOMER";
}

export function mayOpen(user: WithPermissions, item: NavItem): boolean {
  return canAny(user, ...item.anyOf);
}

/**
 * Where a user belongs after signing in: the dashboard if they may see it,
 * otherwise the field view for whoever carries out work (manual §9),
 * otherwise the first section their permissions open. Landing someone on a
 * page that answers "you do not have access" is a poor first screen.
 */
export function landingPathFor(user: WithPermissions): string {
  if (isPortalUser(user)) return "/portal";
  if (canAny(user, "dashboard.view")) return "/";
  if (canAny(user, "workOrders.execute")) return "/my-day";
  return (
    NAV_ITEMS.find((item) => item.href !== "/" && item.landing !== false && mayOpen(user, item))?.href ??
    "/"
  );
}
