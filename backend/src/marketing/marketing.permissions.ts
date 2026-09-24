import { RoleName } from '../../generated/prisma/enums';
import { definePermissions } from '../permissions/define-permissions';

const {
  OPERATIONS_MANAGER: OM,
  SALES: SA,
  FINANCE: FI,
  MARKETING: MK,
} = RoleName;

/**
 * Marketing and advertising (نظام التسويق والإعلانات): campaigns, ads, spend,
 * KPIs and the marketing team's targets.
 */
export const MARKETING_PERMISSIONS = definePermissions('marketing', {
  // Campaigns, their performance, the KPI panel and team performance.
  // Finance sees it because ROI is spend against invoiced revenue.
  view: [OM, SA, FI, MK],
  // Create and edit campaigns and ads, update ad metrics, log field work.
  manageCampaigns: [OM, MK],
  // Monthly targets per marketer. Marketers do not set their own.
  setTargets: [OM],
});

/**
 * The lead pipeline (العملاء المحتملون). Sales owns the customer and quote
 * relationship (manual §19), so it works leads alongside marketing.
 */
export const LEAD_PERMISSIONS = definePermissions('leads', {
  read: [OM, SA, MK],
  // Create leads, and work, convert and log activity on one's own or
  // unassigned leads.
  write: [OM, SA, MK],
  // Work any lead, whoever it is assigned to, and assign leads to others.
  manageAll: [OM, SA],
  delete: [OM],
});
