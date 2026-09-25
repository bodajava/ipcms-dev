import {
  AlarmClock,
  BadgeDollarSign,
  BarChart3,
  Bug,
  CalendarCheck,
  ClipboardCheck,
  Coins,
  Crosshair,
  HandCoins,
  Hourglass,
  Megaphone,
  MessageCircleWarning,
  Package,
  PackageSearch,
  Receipt,
  UserCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";

/**
 * Presentation for each report in the center. Which reports a user sees,
 * and which filters each takes, comes from the server's catalogue
 * (GET /reports/center); this only adds an icon.
 */
export const REPORT_ICONS: Record<string, LucideIcon> = {
  revenue: BadgeDollarSign,
  collections: Coins,
  aging: Hourglass,
  payables: HandCoins,
  sales: BarChart3,
  expenses: Wallet,
  payroll: Receipt,
  "technician-visits": UserCheck,
  "pest-activity": Bug,
  "device-activity": Crosshair,
  "material-consumption": Package,
  "stock-valuation": PackageSearch,
  "stock-alerts": AlarmClock,
  complaints: MessageCircleWarning,
  "quality-audits": ClipboardCheck,
  attendance: CalendarCheck,
  marketing: Megaphone,
};

export const REPORT_CATEGORY_ORDER = ["finance", "operations", "inventory", "quality", "people", "growth"] as const;
