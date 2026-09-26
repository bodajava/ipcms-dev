/**
 * Same origin, always — see the rewrite in next.config.ts.
 *
 * This used to be the backend's own address. That made the session cookie a
 * third-party cookie, which browsers discard: in Safari every reload ended the
 * session. Going through this origin keeps the cookie first-party, and removes
 * the need for CORS.
 *
 * Deliberately not configurable from the browser. The backend's address is a
 * server-side setting (BACKEND_ORIGIN) so there is no way to point the client
 * back at a cross-site URL and reintroduce the bug.
 */
const API_URL = "/api/backend";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  /**
   * Effective permission keys (role grants plus personal exceptions), as the
   * server resolved them when the session was issued or last refreshed.
   */
  permissions: string[];
  /** Set for a customer portal login: the one customer it belongs to. */
  customer?: { id: string; name: string } | null;
}

export interface SessionResponse {
  accessToken: string;
  user: AuthUser;
}

// The access token lives in memory only — never localStorage, which is
// readable by any injected script. It's lost on reload by design; the
// httpOnly refresh cookie restores the session instead (see restoreSession).
let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function parseError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return typeof body?.message === "string" ? body.message : res.statusText;
  } catch {
    return res.statusText;
  }
}

// Every authenticated call goes through here. On a 401 it tries a single
// silent refresh and replays the request once — so a merely-expired access
// token never surfaces to the user as an error.
export async function apiFetch(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<Response> {
  // On a hard load a page's queries mount before AuthProvider starts the
  // session restore (child effects run first), so without this each one went
  // out with no token, came back 401 and rotated the refresh token a second
  // time. Until the first restore of this page load has settled, a call with
  // no token waits for it — sharing the one in-flight refresh — instead.
  let waitedForSession = false;
  if (!accessToken && !sessionSettled && retryOn401 && !path.startsWith("/auth/")) {
    waitedForSession = true;
    await restoreSession().catch(() => null);
  }

  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  if (res.status === 401 && retryOn401 && !waitedForSession && path !== "/auth/refresh") {
    const refreshed = await restoreSession();
    if (refreshed) return apiFetch(path, init, false);
  }

  return res;
}

export async function login(email: string, password: string): Promise<SessionResponse> {
  const res = await apiFetch(
    "/auth/login",
    { method: "POST", body: JSON.stringify({ email, password }) },
    false,
  );
  if (!res.ok) throw new ApiError(await parseError(res), res.status);

  const session: SessionResponse = await res.json();
  setAccessToken(session.accessToken);
  return session;
}

// Password reset by emailed one-time code. Both calls are public, and the
// request answers the same whether or not the address has an account.
// `locale` is the language the page is shown in; the server writes the code
// email in it, whatever the browser's own language preference says.
export async function requestPasswordReset(email: string, locale: string): Promise<void> {
  const res = await apiFetch(
    "/auth/password-reset/request",
    { method: "POST", body: JSON.stringify({ email }), headers: { "Accept-Language": locale } },
    false,
  );
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
}

export async function confirmPasswordReset(input: { email: string; code: string; newPassword: string }): Promise<void> {
  const res = await apiFetch(
    "/auth/password-reset/confirm",
    { method: "POST", body: JSON.stringify(input) },
    false,
  );
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
}

// Concurrent callers must share one refresh. The server rotates the refresh
// token and treats a second use of an already-rotated token as theft,
// revoking every session — so two parallel refreshes (React StrictMode's
// double-invoked effects, or several requests 401-ing at once) would log the
// user out. This promise collapses them into a single round trip.
let inFlightRefresh: Promise<SessionResponse | null> | null = null;

// Set once the first refresh of this page load has returned, either way.
// After that a call without a token is simply anonymous (the sign-in and
// setup pages), and apiFetch no longer waits for a restore first.
let sessionSettled = false;

// Told about every silent refresh, so the signed-in user (and with it their
// permissions) is replaced when an administrator has changed them — at the
// latest when the 15-minute access token next expires.
const sessionListeners = new Set<(session: SessionResponse) => void>();

export function onSessionRefreshed(listener: (session: SessionResponse) => void) {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

// Exchanges the httpOnly refresh cookie for a fresh access token. Returns
// null when there's no valid session — that's the normal "not logged in"
// path, not an error.
export function restoreSession(): Promise<SessionResponse | null> {
  inFlightRefresh ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const session: SessionResponse = await res.json();
      setAccessToken(session.accessToken);
      sessionListeners.forEach((listener) => listener(session));
      return session;
    } finally {
      inFlightRefresh = null;
      sessionSettled = true;
    }
  })();

  return inFlightRefresh;
}

export async function logout(): Promise<void> {
  await apiFetch("/auth/logout", { method: "POST" }, false);
  setAccessToken(null);
}

// --- first-run setup ---------------------------------------------------------

export interface SetupStatus {
  configured: boolean;
}

export interface SetupCompanyInput {
  nameAr: string;
  nameEn: string;
  taxNumber?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  currency?: string;
  timezone?: string;
}

export interface SetupAdminInput {
  fullName: string;
  email: string;
  password: string;
}

export const getSetupStatus = () => getJson<SetupStatus>('/setup/status');

export const completeSetup = (company: SetupCompanyInput, admin: SetupAdminInput) =>
  postJson<{ success: true }>('/setup/complete', { company, admin });

// --- domain reads -----------------------------------------------------------

export interface DashboardSummary {
  visitsToday: number;
  overdueVisits: number;
  newInspections: number;
  activeContracts: number;
  expiringContracts: number;
  openComplaints: number;
  awaitingReview: number;
  outstandingAmount: string;
  overdueAmount: string;
  lowStockCount: number;
  techniciansOnDuty: number;
  expiringBatches: number;
}

export interface RecentVisit {
  id: string;
  reference: string;
  status: string;
  scheduledAt: string;
  site: { id: string; name: string; city: string; customer: { id: string; name: string } };
  serviceType: { nameEn: string; nameAr: string } | null;
  technician: { id: string; fullName: string } | null;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await apiFetch(path);
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}

export const getDashboardSummary = () => getJson<DashboardSummary>('/dashboard/summary');
export const getRecentVisits = () => getJson<RecentVisit[]>('/dashboard/recent-visits?limit=8');

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface BranchSummary {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
}

export interface BranchRow extends BranchSummary {
  city: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  _count: {
    users: number;
    teams: number;
    warehouses: number;
    assets: number;
    sites: number;
    purchaseOrders: number;
  };
}

export const getBranches = () => getJson<BranchRow[]>('/branches');
export const createBranch = (input: {
  code: string;
  nameAr: string;
  nameEn: string;
  city?: string;
  address?: string;
  phone?: string;
  email?: string;
}) => postJson<BranchRow>('/branches', input);
export const updateBranch = (
  id: string,
  input: Partial<Omit<BranchRow, 'id' | '_count'>>,
) => patchJson<BranchRow>(`/branches/${id}`, input);

export interface CustomerRow {
  id: string;
  code: string;
  name: string;
  type: string;
  isActive: boolean;
  contacts: CustomerContact[];
  _count: { sites: number; contracts: number };
}

export interface CustomerContact {
  id: string;
  name: string;
  role: string | null;
  phone: string;
  email: string | null;
  isPrimary: boolean;
}

export interface CustomerDetail extends Omit<CustomerRow, '_count'> {
  taxNumber: string | null;
  notes: string | null;
  // The customer's own records: each row without the customer it belongs
  // to (and the sites without their counts), as GET /customers/:id sends them.
  sites: Omit<SiteRow, 'customer' | 'branch' | '_count'>[];
  contracts: Omit<ContractRow, 'customer'>[];
  inspections: Omit<InspectionRow, 'customer'>[];
  invoices: Omit<InvoiceRow, 'customer'>[];
  complaints: Omit<ComplaintRow, 'customer' | 'raisedBy' | 'channel'>[];
}

export const getCustomer = (id: string) => getJson<CustomerDetail>(`/customers/${id}`);

export const updateCustomer = (
  id: string,
  input: { name?: string; type?: string; taxNumber?: string; notes?: string; isActive?: boolean },
) => patchJson<CustomerDetail>(`/customers/${id}`, input);

export const addCustomerContact = (
  customerId: string,
  input: { name: string; role?: string; phone: string; email?: string; isPrimary?: boolean },
) => postJson<CustomerContact>(`/customers/${customerId}/contacts`, input);

export const updateCustomerContact = (
  customerId: string,
  contactId: string,
  input: { name?: string; role?: string; phone?: string; email?: string; isPrimary?: boolean },
) => patchJson<CustomerContact>(`/customers/${customerId}/contacts/${contactId}`, input);

export async function removeCustomerContact(customerId: string, contactId: string) {
  const res = await apiFetch(`/customers/${customerId}/contacts/${contactId}`, { method: 'DELETE' });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
}

export const getCustomers = (page = 1, q = '', pageSize = 25) =>
  getJson<Paginated<CustomerRow>>(
    `/customers?page=${page}&pageSize=${pageSize}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
  );

export interface ContractRow {
  id: string;
  reference: string;
  status: string;
  frequency: string;
  startDate: string;
  endDate: string;
  value: string;
  customer: { id: string; name: string };
  site: { id: string; name: string; city: string };
  quote?: { id: string; reference: string } | null;
  _count: { visits: number; signatures?: number };
}

export const getContracts = (page = 1, pageSize = 25) =>
  getJson<Paginated<ContractRow>>(`/contracts?page=${page}&pageSize=${pageSize}`);

export interface InspectionRow {
  id: string;
  reference: string;
  status: string;
  scheduledAt: string;
  overallSeverity: string | null;
  customer: { id: string; name: string };
  site: { id: string; name: string; city: string };
  inspector: { id: string; fullName: string } | null;
  _count: { findings: number };
}

export const getInspections = (page = 1, pageSize = 25) =>
  getJson<Paginated<InspectionRow>>(`/inspections?page=${page}&pageSize=${pageSize}`);

export interface VisitRow {
  id: string;
  reference: string;
  status: string;
  kind: string;
  priority: string;
  scheduledAt: string;
  site: { id: string; name: string; city: string; customer: { id: string; name: string } };
  serviceType: { nameEn: string; nameAr: string } | null;
  technician: { id: string; fullName: string } | null;
  team: { id: string; name: string } | null;
  workOrder: { id: string; reference: string; status: string } | null;
  durationMinutes?: number;
}

export const getVisits = (page = 1, pageSize = 25) =>
  getJson<Paginated<VisitRow>>(`/visits?page=${page}&pageSize=${pageSize}`);

export interface AlertBatch {
  id: string;
  batchNo: string;
  quantity: string;
  expiryDate: string;
  product: { id: string; nameEn: string; nameAr: string; unit: string };
  warehouse: { id: string; name: string };
}

export interface InventoryAlerts {
  windowDays: number;
  lowStock: {
    id: string;
    code: string;
    nameEn: string;
    nameAr: string;
    unit: string;
    onHand: string;
    reorderLevel: string;
  }[];
  warehouseLowStock: {
    productId: string;
    code: string;
    nameEn: string;
    nameAr: string;
    unit: string;
    warehouse: { id: string; name: string };
    onHand: string;
    reorderLevel: string;
    targetLevel: string | null;
  }[];
  /** Still in date, expiring within the window. */
  expiring: AlertBatch[];
  /** Past their date: must not be used (§10). */
  expired: AlertBatch[];
  negative: Omit<AlertBatch, 'expiryDate'>[];
}

export const getInventoryAlerts = () => getJson<InventoryAlerts>('/inventory/alerts');

export interface SiteRow {
  id: string;
  name: string;
  address: string;
  city: string;
  areaSqm: string | null;
  facilityType: string | null;
  activityNotes: string | null;
  accessNotes: string | null;
  riskNotes: string | null;
  customer: { id: string; name: string; code: string };
  branch: BranchSummary | null;
  latitude: number | null;
  longitude: number | null;
  _count: { areas: number; visits: number; devices?: number };
}

export const getSites = (page = 1, q = '', pageSize = 25, customerId?: string) =>
  getJson<Paginated<SiteRow>>(
    `/sites?page=${page}&pageSize=${pageSize}${q ? `&q=${encodeURIComponent(q)}` : ''}${
      customerId ? `&customerId=${encodeURIComponent(customerId)}` : ''
    }`,
  );

export interface ProductRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  kind: string;
  unit: string;
  activeIngredient: string | null;
  registrationNo: string | null;
  supplier: string | null;
  packSize: string | null;
  packDescription: string | null;
  safetyDataSheetUrl: string | null;
  unitCost: string | null;
  onHand: string;
  reorderLevel: string;
  batchCount: number;
}

export const getProducts = (page = 1, q = '', pageSize = 25) =>
  getJson<Paginated<ProductRow>>(
    `/inventory/products?page=${page}&pageSize=${pageSize}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
  );

export interface ComplaintRow {
  id: string;
  reference: string;
  status: string;
  severity: string;
  subject: string;
  createdAt: string;
  customer: { id: string; name: string };
  site: { id: string; name: string } | null;
  assignedTo: { id: string; fullName: string } | null;
  /** STAFF, or PORTAL when the customer raised it through the portal. */
  channel?: 'STAFF' | 'PORTAL';
  raisedBy?: { id: string; fullName: string } | null;
}

export const getComplaints = (page = 1, pageSize = 25) =>
  getJson<Paginated<ComplaintRow>>(`/complaints?page=${page}&pageSize=${pageSize}`);

export const assignComplaint = (id: string, userId: string) =>
  patchJson<ComplaintRow>(`/complaints/${id}/assign/${userId}`, {});

export interface InvoiceRow {
  id: string;
  reference: string;
  status: string;
  issueDate: string;
  dueDate: string;
  total: string;
  amountPaid: string;
  customer: { id: string; name: string };
  contract: { id: string; reference: string } | null;
  cancelReason?: string | null;
}

export const getInvoices = (page = 1, status = '', pageSize = 25) =>
  getJson<Paginated<InvoiceRow>>(
    `/invoices?page=${page}&pageSize=${pageSize}${status ? `&status=${status}` : ''}`,
  );

export interface WorkOrderRow {
  id: string;
  reference: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  visit: {
    reference: string;
    site: { name: string; customer: { id: string; name: string } };
    technician: { id: string; fullName: string } | null;
  };
  _count: { materials: number };
}

export const getWorkOrders = (page = 1, pageSize = 25) =>
  getJson<Paginated<WorkOrderRow>>(`/work-orders?page=${page}&pageSize=${pageSize}`);

// --- domain writes ----------------------------------------------------------

async function patchJson<T>(path: string, body: unknown): Promise<T> {
  const res = await apiFetch(path, { method: 'PATCH', body: JSON.stringify(body) });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}

async function putJson<T>(path: string, body: unknown): Promise<T> {
  const res = await apiFetch(path, { method: 'PUT', body: JSON.stringify(body) });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}

export interface CreateCustomerInput {
  name: string;
  type: string;
  taxNumber?: string;
  notes?: string;
  contacts?: { name: string; phone: string; isPrimary?: boolean }[];
}

export const createCustomer = (input: CreateCustomerInput) =>
  postJson<CustomerRow>('/customers', input);

export interface CreateSiteInput {
  customerId: string;
  branchId?: string;
  name: string;
  address: string;
  city: string;
  areaSqm?: number;
  facilityType?: string;
  activityNotes?: string;
  accessNotes?: string;
  riskNotes?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export const createSite = (input: CreateSiteInput) => postJson<SiteRow>('/sites', input);
export const updateSite = (id: string, input: Partial<CreateSiteInput>) =>
  patchJson<SiteRow>(`/sites/${id}`, input);

export interface CreateInspectionInput {
  customerId: string;
  siteId: string;
  scheduledAt: string;
  inspectorId?: string;
  notes?: string;
  durationMinutes?: number;
}

export const createInspection = (input: CreateInspectionInput) =>
  postJson<InspectionRow>('/inspections', input);

// Lookup lists the create forms need.
export interface Technician {
  id: string;
  fullName: string;
  email: string;
  role: { name: string };
}

export const getTechnicians = () => getJson<Technician[]>('/reference-data/technicians');
export const getComplaintAssignees = () =>
  getJson<Technician[]>('/reference-data/complaint-assignees');

// --- technician field flow (manual §9) --------------------------------------

export interface MyDayVisit {
  id: string;
  reference: string;
  status: string;
  kind: string;
  scheduledAt: string;
  notes: string | null;
  site: {
    id: string;
    name: string;
    address: string;
    city: string;
    accessNotes: string | null;
    latitude: number | null;
    longitude: number | null;
    customer: { id: string; name: string };
    areas: { id: string; name: string; kind: string }[];
    _count?: { devices: number };
  };
  serviceType: { id: string; nameEn: string; nameAr: string } | null;
  contract: { id: string; reference: string; scope: string | null } | null;
  workOrder: {
    id: string;
    reference: string;
    status: string;
    _count?: { deviceReadings: number };
  } | null;
}

export const getMyDay = (date?: string) =>
  getJson<MyDayVisit[]>(`/visits/my-day${date ? `?date=${date}` : ''}`);

export interface BatchRow {
  id: string;
  batchNo: string;
  quantity: string;
  expiryDate: string | null;
  product: { id: string; nameEn: string; nameAr: string; unit: string };
  warehouse: { id: string; name: string };
}

export const getBatches = () => getJson<BatchRow[]>('/inventory/batches');

export interface WorkOrderDetail {
  id: string;
  reference: string;
  status: string;
}

export const startWorkOrder = (visitId: string) =>
  postJson<WorkOrderDetail>(`/work-orders/start/${visitId}`, {});

export interface CompleteWorkOrderInput {
  observations?: {
    pestTypeId: string;
    severity: string;
    locationNote?: string;
    notes?: string;
  }[];
  treatmentNotes?: string;
  postServiceAdvice?: string;
  // PNG data URL from the signature pad, with who signed for the customer.
  customerSignature?: string;
  customerSignerName?: string;
  customerSignerTitle?: string;
  signatureMethod?: SignatureMethod;
  photoUrls?: string[];
  materials: { batchId: string; quantity: number; dosageNote?: string }[];
}

export const completeWorkOrder = (id: string, input: CompleteWorkOrderInput) =>
  postJson<WorkOrderDetail>(`/work-orders/${id}/complete`, input);

// --- reports (manual §17) ----------------------------------------------------

export interface RevenueReport {
  windowDays: number;
  invoicedTotal: string;
  invoiceCount: number;
  collectedTotal: string;
  paymentCount: number;
  completedVisits: number;
}

export const getRevenue = (days = 30) =>
  getJson<RevenueReport>(`/dashboard/revenue?days=${days}`);

export interface TechnicianPerformance {
  technicianId: string;
  fullName: string;
  completed: number;
  total: number;
}

export const getTechnicianPerformance = (days = 30) =>
  getJson<TechnicianPerformance[]>(`/dashboard/technician-performance?days=${days}`);

export const getExpiringContracts = (days = 60) =>
  getJson<Paginated<ContractRow>>(`/contracts?expiringInDays=${days}&pageSize=50`);

export const getOverdueInvoices = () =>
  getJson<Paginated<InvoiceRow>>(`/invoices?overdue=true&pageSize=50`);

// --- uploads -----------------------------------------------------------------

export interface UploadedPhoto {
  key: string;
  url: string;
}

// Multipart, so Content-Type must be left to the browser: setting it by hand
// omits the multipart boundary and the server cannot parse the body.
export async function uploadWorkOrderPhoto(file: File): Promise<UploadedPhoto> {
  return uploadPhoto(file, '/uploads/work-order-photo');
}

export async function uploadInspectionPhoto(file: File): Promise<UploadedPhoto> {
  return uploadPhoto(file, '/uploads/inspection-photo');
}

export async function uploadExpenseReceipt(file: File): Promise<UploadedPhoto> {
  return uploadPhoto(file, '/uploads/expense-receipt');
}

export async function uploadSupplierBill(file: File): Promise<UploadedPhoto> {
  return uploadPhoto(file, '/uploads/supplier-bill');
}

async function uploadPhoto(file: File, path: string): Promise<UploadedPhoto> {
  const body = new FormData();
  body.append('file', file);

  const headers = new Headers();
  const token = getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers,
    body,
    credentials: 'include',
  });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}

// --- quotes and contracts ----------------------------------------------------

export interface ServiceTypeRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  kind: string;
}

export const getServiceTypes = () => getJson<ServiceTypeRow[]>('/reference-data/service-types');

export interface QuoteLineInput {
  serviceTypeId: string;
  description?: string;
  quantity?: number;
  unitPrice: number;
  areaSqm?: number;
  discountRate?: number;
}

export interface CreateQuoteInput {
  customerId: string;
  siteId?: string;
  inspectionId?: string;
  title?: string;
  validUntil?: string;
  taxRate?: number;
  discountAmount?: number;
  terms?: string;
  notes?: string;
  /** The marketing lead this quote answers (already this customer). */
  leadId?: string;
  lines: QuoteLineInput[];
}

export type UpdateQuoteInput = Partial<
  Omit<CreateQuoteInput, 'customerId' | 'siteId' | 'inspectionId' | 'validUntil' | 'leadId'>
> & {
  validUntil?: string | null;
  siteId?: string | null;
  inspectionId?: string | null;
};

export type QuoteStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';

export interface QuoteRow {
  id: string;
  reference: string;
  status: QuoteStatus;
  title: string | null;
  subtotal: string;
  discountTotal: string;
  taxRate: string;
  taxTotal: string;
  total: string;
  validUntil: string | null;
  sentAt: string | null;
  createdAt: string;
  customer: { id: string; name: string; code?: string };
  site: { id: string; name: string; city: string } | null;
  createdBy: { id: string; fullName: string } | null;
  contracts: { id: string; reference: string; status: string }[];
  lead?: { id: string; reference: string; contactName: string } | null;
  isExpired: boolean;
  daysToExpiry: number | null;
  _count?: { lines: number };
}

export interface QuoteLineDetail {
  id: string;
  sortOrder: number;
  description: string | null;
  areaSqm: string | null;
  quantity: string;
  unitPrice: string;
  discountRate: string;
  lineTotal: string;
  serviceType: { id: string; code: string; nameAr: string; nameEn: string; kind: string };
}

export type QuoteEventKind = 'CREATED' | 'UPDATED' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'REVISED';

export interface QuoteEvent {
  id: string;
  kind: QuoteEventKind;
  toStatus: QuoteStatus | null;
  note: string | null;
  createdAt: string;
  actor: { id: string; fullName: string } | null;
}

export interface QuoteDetail extends Omit<QuoteRow, 'customer' | 'site' | 'contracts' | '_count'> {
  customerId: string;
  siteId: string | null;
  inspectionId: string | null;
  terms: string | null;
  notes: string | null;
  discountAmount: string;
  acceptedAt: string | null;
  rejectedAt: string | null;
  rejectedReason: string | null;
  revisedFromId: string | null;
  gross: string;
  lineDiscounts: string;
  customer: {
    id: string;
    code: string;
    name: string;
    type: string;
    taxNumber: string | null;
    contacts: CustomerContact[];
  };
  site: { id: string; name: string; address: string; city: string; facilityType: string | null } | null;
  inspection: {
    id: string;
    reference: string;
    scheduledAt: string;
    completedAt: string | null;
    overallSeverity: string | null;
  } | null;
  lines: QuoteLineDetail[];
  contracts: ContractRow[];
  events: QuoteEvent[];
  revisedFrom: { id: string; reference: string; status: QuoteStatus } | null;
  revisions: { id: string; reference: string; status: QuoteStatus; createdAt: string }[];
}

export interface QuoteStats {
  byStatus: Record<QuoteStatus, number>;
  openValue: string;
  acceptedValue90d: string;
  conversionRate90d: number | null;
  expiringSoon: number;
}

export interface QuoteFilters {
  q?: string;
  status?: QuoteStatus;
  customerId?: string;
  expiringInDays?: number;
}

export const createQuote = (input: CreateQuoteInput) => postJson<QuoteRow>('/quotes', input);

export const getQuotes = (page = 1, pageSize = 25, filters: QuoteFilters = {}) => {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (filters.q?.trim()) params.set('q', filters.q.trim());
  if (filters.status) params.set('status', filters.status);
  if (filters.customerId) params.set('customerId', filters.customerId);
  if (filters.expiringInDays) params.set('expiringInDays', String(filters.expiringInDays));
  return getJson<Paginated<QuoteRow>>(`/quotes?${params.toString()}`);
};

export const getQuote = (id: string) => getJson<QuoteDetail>(`/quotes/${id}`);
export const getQuoteStats = () => getJson<QuoteStats>('/quotes/stats');
export const updateQuote = (id: string, input: UpdateQuoteInput) =>
  patchJson<QuoteRow>(`/quotes/${id}`, input);
export const sendQuote = (id: string) => patchJson<QuoteRow>(`/quotes/${id}/send`, {});
export const rejectQuote = (id: string, reason?: string) =>
  patchJson<QuoteRow>(`/quotes/${id}/reject`, { reason: reason || undefined });
export const reviseQuote = (id: string) => postJson<QuoteRow>(`/quotes/${id}/revise`, {});

export interface AcceptQuoteInput {
  siteId?: string;
  frequency: string;
  startDate: string;
  endDate: string;
  visitsPerPeriod?: number;
  scope?: string;
}

export const acceptQuote = (quoteId: string, input: AcceptQuoteInput) =>
  postJson<ContractRow>(`/quotes/${quoteId}/accept`, input);

/** The letterhead printed documents carry (setup wizard, then env). */
export interface CompanyProfile {
  nameAr: string;
  nameEn: string;
  taxNumber: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  currency: string;
  timezone: string;
}

export const getCompanyProfile = () => getJson<CompanyProfile>('/reference-data/company');

export const generateSchedule = (
  contractId: string,
  input: { from?: string; technicianId?: string; teamId?: string } = {},
) => postJson<{ created: number }>(`/contracts/${contractId}/generate-schedule`, input);

// --- complaints (§14) --------------------------------------------------------

export const createComplaint = (input: {
  customerId: string;
  subject: string;
  description: string;
  siteId?: string;
  severity?: string;
}) => postJson<ComplaintRow>('/complaints', input);

export const resolveComplaint = (
  id: string,
  input: { rootCause: string; correctiveAction: string },
) => postJson<ComplaintRow>(`/complaints/${id}/resolve`, input);

export const closeComplaint = (id: string) =>
  patchJson<ComplaintRow>(`/complaints/${id}/close`, {});

// --- invoices and payments (§16) ---------------------------------------------

export const createInvoice = (input: {
  customerId: string;
  contractId?: string;
  projectId?: string;
  dueDate: string;
  taxRate?: number;
  lines: { description: string; quantity?: number; unitPrice: number; visitId?: string }[];
}) => postJson<InvoiceRow>('/invoices', input);

export const issueInvoice = (id: string) =>
  patchJson<InvoiceRow>(`/invoices/${id}/issue`, {});

export const recordPayment = (
  id: string,
  input: {
    amount: number;
    method: string;
    reference?: string;
    paidAt?: string;
    treasuryAccountId?: string;
  },
) => postJson<InvoiceRow>(`/invoices/${id}/payments`, input);

export const cancelInvoice = (id: string, reason: string) =>
  postJson<InvoiceRow>(`/invoices/${id}/cancel`, { reason });

export const reverseInvoicePayment = (id: string, paymentId: string, reason: string) =>
  postJson<InvoiceRow>(`/invoices/${id}/payments/${paymentId}/reverse`, { reason });

// --- inventory movements (§11) -----------------------------------------------

export const receiveStock = (input: {
  productId: string;
  warehouseId: string;
  batchNo: string;
  quantity: number;
  expiryDate?: string;
  supplier?: string;
}) => postJson<unknown>('/inventory/receive', input);

// The movement kind decides the sign, so quantity is always positive — the
// server rejects a negative one. `notes` is the required reason for the
// correction, and must be at least 3 characters.
export const adjustStock = (input: {
  batchId: string;
  kind: string;
  quantity: number;
  notes: string;
  // Who is taking it (§11 العهدة). Only meaningful outbound.
  issuedToId?: string;
}) => postJson<unknown>('/inventory/adjust', input);

export interface WarehouseRow {
  id: string;
  name: string;
  code: string;
  kind: string;
  branch: BranchSummary | null;
}
export const getWarehouses = () => getJson<WarehouseRow[]>('/inventory/warehouses');

export interface ProductInput {
  code: string;
  nameEn: string;
  nameAr: string;
  kind: string;
  unit: string;
  activeIngredient?: string;
  registrationNo?: string;
  packSize?: number;
  packDescription?: string;
  supplier?: string;
  safetyDataSheetUrl?: string;
  reorderLevel?: number;
  unitCost?: number;
}

export const createProduct = (input: ProductInput) =>
  postJson<ProductRow>('/inventory/products', input);

export const updateProduct = (id: string, input: ProductInput) =>
  patchJson<ProductRow>(`/inventory/products/${id}`, input);

export const createWarehouse = (input: { code: string; name: string; kind?: string; branchId?: string }) =>
  postJson<WarehouseRow>('/inventory/warehouses', input);

// --- procurement (§2, §11) -------------------------------------------------

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  taxNumber: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  isActive: boolean;
  paymentTermsDays?: number | null;
  _count: { purchaseOrders: number };
}

export interface PurchaseOrderLineRow {
  id: string;
  productId: string;
  description: string | null;
  quantity: string;
  receivedQuantity: string;
  unitCost: string;
  lineTotal: string;
  billedQuantity?: string;
  product: ProductRow;
}

export interface PurchaseOrderRow {
  id: string;
  reference: string;
  status: string;
  orderedAt: string;
  expectedAt: string | null;
  notes: string | null;
  subtotal: string;
  taxRate: string;
  taxTotal: string;
  total: string;
  rejectedReason: string | null;
  supplierId: string;
  warehouseId: string;
  branchId: string | null;
  supplier: SupplierRow;
  warehouse: WarehouseRow;
  branch: BranchSummary | null;
  createdBy: { id: string; fullName: string } | null;
  approvedBy: { id: string; fullName: string } | null;
  requisition?: { id: string; reference: string } | null;
  lines: PurchaseOrderLineRow[];
  receipts: {
    id: string;
    reference: string;
    receivedAt: string;
    receivedBy: { id: string; fullName: string } | null;
  }[];
}

export const getSuppliers = () => getJson<SupplierRow[]>('/procurement/suppliers');
export const createSupplier = (input: {
  code: string;
  name: string;
  taxNumber?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
}) => postJson<SupplierRow>('/procurement/suppliers', input);
export const updateSupplier = (
  id: string,
  input: Partial<Omit<SupplierRow, 'id' | '_count'>>,
) => patchJson<SupplierRow>(`/procurement/suppliers/${id}`, input);

export const getPurchaseOrders = (page = 1, q = '', status = '', pageSize = 25) =>
  getJson<Paginated<PurchaseOrderRow>>(
    `/procurement/orders?page=${page}&pageSize=${pageSize}${q ? `&q=${encodeURIComponent(q)}` : ''}${status ? `&status=${status}` : ''}`,
  );
export const createPurchaseOrder = (input: {
  supplierId: string;
  warehouseId: string;
  branchId?: string;
  expectedAt?: string;
  notes?: string;
  taxRate?: number;
  lines: { productId: string; description?: string; quantity: number; unitCost: number }[];
}) => postJson<PurchaseOrderRow>('/procurement/orders', input);
export const submitPurchaseOrder = (id: string) =>
  postJson<PurchaseOrderRow>(`/procurement/orders/${id}/submit`, {});
export const approvePurchaseOrder = (id: string) =>
  postJson<PurchaseOrderRow>(`/procurement/orders/${id}/approve`, {});
export const rejectPurchaseOrder = (id: string, reason: string) =>
  postJson<PurchaseOrderRow>(`/procurement/orders/${id}/reject`, { reason });
export const cancelPurchaseOrder = (id: string, reason: string) =>
  postJson<PurchaseOrderRow>(`/procurement/orders/${id}/cancel`, { reason });

export interface PurchaseRequisitionRow {
  id: string;
  reference: string;
  status: string;
  neededBy: string | null;
  justification: string;
  createdAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  branchId: string | null;
  warehouseId: string | null;
  requestedById: string;
  branch: BranchSummary | null;
  warehouse: WarehouseRow | null;
  requestedBy: { id: string; fullName: string };
  approvedBy: { id: string; fullName: string } | null;
  lines: {
    id: string;
    productId: string;
    quantity: string;
    estimatedUnitCost: string | null;
    notes: string | null;
    product: ProductRow;
  }[];
  purchaseOrders: { id: string; reference: string; status: string }[];
}

export const getRequisitions = (page = 1, status = '', mine = false, pageSize = 25) =>
  getJson<Paginated<PurchaseRequisitionRow>>(
    `/procurement/requisitions?page=${page}&pageSize=${pageSize}${status ? `&status=${status}` : ''}${mine ? '&mine=true' : ''}`,
  );
export const createRequisition = (input: {
  branchId?: string;
  warehouseId?: string;
  neededBy?: string;
  justification: string;
  lines: { productId: string; quantity: number; estimatedUnitCost?: number; notes?: string }[];
}) => postJson<PurchaseRequisitionRow>('/procurement/requisitions', input);
export const requisitionAction = (
  id: string,
  action: 'submit' | 'approve' | 'cancel',
) => postJson<PurchaseRequisitionRow>(`/procurement/requisitions/${id}/${action}`, {});
export const rejectRequisition = (id: string, reason: string) =>
  postJson<PurchaseRequisitionRow>(`/procurement/requisitions/${id}/reject`, { reason });
export const convertRequisition = (
  id: string,
  input: {
    supplierId: string;
    warehouseId?: string;
    taxRate?: number;
    expectedAt?: string;
    lines: { requisitionLineId: string; unitCost: number; quantity?: number }[];
  },
) => postJson<PurchaseOrderRow>(`/procurement/requisitions/${id}/convert`, input);
export const receivePurchaseOrder = (
  id: string,
  input: {
    notes?: string;
    lines: {
      purchaseOrderLineId: string;
      quantity: number;
      batchNo: string;
      expiryDate?: string;
    }[];
  },
) => postJson<unknown>(`/procurement/orders/${id}/receipts`, input);

// --- contracts (§7) ----------------------------------------------------------

export const renewContract = (
  id: string,
  input: { startDate: string; endDate: string; frequency?: string; visitsPerPeriod?: number },
) => postJson<ContractRow>(`/contracts/${id}/renew`, input);

// --- visits (§8) -------------------------------------------------------------

export const createVisit = (input: {
  siteId: string;
  scheduledAt: string;
  kind: string;
  priority?: string;
  contractId?: string;
  serviceTypeId?: string;
  technicianId?: string;
  teamId?: string;
  notes?: string;
  durationMinutes?: number;
}) => postJson<VisitRow>('/visits', input);

export const assignVisit = (
  id: string,
  input: { technicianId?: string; teamId?: string; scheduledAt?: string; durationMinutes?: number },
) => patchJson<VisitRow>(`/visits/${id}/assign`, input);

export const setVisitStatus = (id: string, status: string) =>
  patchJson<VisitRow>(`/visits/${id}/status/${status}`, {});

export const setContractStatus = (id: string, status: string) =>
  patchJson<ContractRow>(`/contracts/${id}/status/${status}`, {});

// --- work-order review (§15) -------------------------------------------------

export const reviewWorkOrder = (
  id: string,
  input: { approved: boolean; reviewNotes?: string; raiseNcr?: boolean },
) => postJson<WorkOrderRow>(`/work-orders/${id}/review`, input);

export interface WorkOrderDetailFull extends WorkOrderRow {
  treatmentNotes: string | null;
  postServiceAdvice: string | null;
  customerSignature: string | null;
  photoUrls: string[];
  reviewNotes: string | null;
  signatures?: SignatureView[];
  observations: {
    id: string;
    severity: string;
    locationNote: string | null;
    notes: string | null;
    pestType: { nameEn: string; nameAr: string };
  }[];
  materials: {
    id: string;
    quantity: string;
    dosageNote: string | null;
    batch: { batchNo: string; product: { nameEn: string; nameAr: string; unit: string } };
  }[];
  deviceReadings?: (DeviceReadingRow & {
    device: { id: string; code: string; type: string; placement: string; area: { name: string } | null };
    pestType: { nameEn: string; nameAr: string } | null;
  })[];
}
export const getWorkOrder = (id: string) =>
  getJson<WorkOrderDetailFull>(`/work-orders/${id}`);

// --- inspections: findings (§4/§5) -------------------------------------------

export interface PestTypeRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
}
export const getPestTypes = () => getJson<PestTypeRow[]>('/reference-data/pest-types');

export interface InspectionDetail extends InspectionRow {
  foodAndWaterSources: string | null;
  entryPoints: string | null;
  hygieneAndStorage: string | null;
  contributingFactors: string | null;
  recommendations: string | null;
  previousTreatment: string | null;
  notes: string | null;
  photoUrls: string[];
  site: InspectionRow['site'] & {
    areas: { id: string; name: string; kind: string }[];
  };
  findings: {
    id: string;
    severity: string;
    evidence: string | null;
    locationNote: string | null;
    photoUrl: string | null;
    pestType: PestTypeRow;
    area: { id: string; name: string } | null;
  }[];
}
export const getInspection = (id: string) =>
  getJson<InspectionDetail>(`/inspections/${id}`);

export const completeInspection = (
  id: string,
  input: {
    overallSeverity: string;
    // §4's three factor groups, asked separately.
    foodAndWaterSources?: string;
    entryPoints?: string;
    hygieneAndStorage?: string;
    contributingFactors?: string;
    recommendations?: string;
    previousTreatment?: string;
    notes?: string;
    photoUrls?: string[];
    customerSignature?: string;
    customerSignerName?: string;
    customerSignerTitle?: string;
    signatureMethod?: SignatureMethod;
    findings: {
      pestTypeId: string;
      severity: string;
      areaId?: string;
      evidence?: string;
      locationNote?: string;
      photoUrl?: string;
    }[];
  },
) => postJson<InspectionDetail>(`/inspections/${id}/complete`, input);

export interface SiteAreaRow {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  areaSqm: string | null;
}

export interface SiteDetail extends SiteRow {
  areas: SiteAreaRow[];
  contracts: ContractRow[];
  visits: VisitRow[];
  inspections: InspectionRow[];
}

export const getSite = (id: string) => getJson<SiteDetail>(`/sites/${id}`);

export const addSiteArea = (
  siteId: string,
  input: { name: string; kind: string; parentId?: string; areaSqm?: number },
) => postJson<SiteAreaRow>(`/sites/${siteId}/areas`, input);

export const updateSiteArea = (
  siteId: string,
  areaId: string,
  input: { name?: string; kind?: string; parentId?: string; areaSqm?: number },
) => patchJson<SiteAreaRow>(`/sites/${siteId}/areas/${areaId}`, input);

export async function removeSiteArea(siteId: string, areaId: string) {
  const res = await apiFetch(`/sites/${siteId}/areas/${areaId}`, { method: 'DELETE' });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
}

// --- projects, assets, teams (§2, §12, §13) ----------------------------------

export interface ProjectRow {
  id: string;
  reference: string;
  name: string;
  status: string;
  startDate: string;
  endDate: string | null;
  budget: string | null;
  customer: { id: string; name: string };
  site: { id: string; name: string } | null;
  manager: { id: string; fullName: string } | null;
  _count: { contracts: number; visits: number };
}
export const getProjects = (page = 1, q = '', pageSize = 25) =>
  getJson<Paginated<ProjectRow>>(
    `/projects?page=${page}&pageSize=${pageSize}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
  );
export const createProject = (input: {
  name: string;
  customerId: string;
  startDate: string;
  siteId?: string;
  managerId?: string;
  endDate?: string;
  budget?: number;
  description?: string;
}) => postJson<ProjectRow>('/projects', input);
export const updateProject = (
  id: string,
  input: {
    name?: string;
    status?: string;
    siteId?: string;
    managerId?: string;
    startDate?: string;
    endDate?: string;
    budget?: number;
    description?: string;
  },
) => patchJson<ProjectRow>(`/projects/${id}`, input);

export interface AssetRow {
  id: string;
  code: string;
  name: string;
  kind: string;
  status: string;
  serialNumber: string | null;
  plateNumber: string | null;
  lastServiceAt: string | null;
  nextServiceAt: string | null;
  assignedTo: { id: string; fullName: string } | null;
  branch: BranchSummary | null;
}
export const getAssets = (page = 1, q = '', pageSize = 25) =>
  getJson<Paginated<AssetRow>>(
    `/assets?page=${page}&pageSize=${pageSize}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
  );
export const createAsset = (input: {
  code: string;
  name: string;
  kind: string;
  serialNumber?: string;
  plateNumber?: string;
  nextServiceAt?: string;
  branchId?: string;
}) => postJson<AssetRow>('/assets', input);
export const assignAsset = (id: string, assignedToId?: string) =>
  postJson<AssetRow>(`/assets/${id}/assign`, { assignedToId });
export const serviceAsset = (
  id: string,
  input: { servicedAt: string; nextServiceAt?: string; notes?: string },
) => postJson<AssetRow>(`/assets/${id}/service`, input);

export interface TeamRow {
  id: string;
  name: string;
  isActive: boolean;
  branch: BranchSummary | null;
  members: {
    id: string;
    user: { id: string; fullName: string; email: string; role: { name: string } };
  }[];
  _count: { visits: number };
}
export const getTeams = () => getJson<TeamRow[]>('/teams');
export const createTeam = (name: string, branchId?: string) =>
  postJson<TeamRow>('/teams', { name, branchId });
export const addTeamMember = (teamId: string, userId: string) =>
  postJson<unknown>(`/teams/${teamId}/members`, { userId });
export async function removeTeamMember(teamId: string, userId: string) {
  const res = await apiFetch(`/teams/${teamId}/members/${userId}`, { method: 'DELETE' });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}

export interface MaterialConsumption {
  from: string;
  to: string;
  items: {
    productId: string;
    code: string;
    nameEn: string;
    nameAr: string;
    unit: string;
    quantity: string;
    workOrderCount: number;
  }[];
}
export interface ActivityReport {
  from: string;
  to: string;
  visitsCompleted: number;
  visitsMissed: number;
  inspectionsCompleted: number;
  workOrdersReviewed: number;
  complaintsRaised: number;
  invoicesIssued: number;
  paymentsRecorded: number;
  collected: string;
}
export const getActivity = (from?: string, to?: string) => {
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const qs = q.toString();
  return getJson<ActivityReport>(`/reports/activity${qs ? `?${qs}` : ''}`);
};

export interface StockPositionRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  kind: string;
  unit: string;
  onHand: string;
  reorderLevel: string;
  belowReorder: boolean;
  batches: {
    batchNo: string;
    quantity: string;
    expiryDate: string | null;
    expired: boolean;
    expiringSoon: boolean;
    warehouse: string;
  }[];
}
export const getStockPosition = () =>
  getJson<StockPositionRow[]>('/reports/stock-position');

export const getMaterialConsumption = () =>
  getJson<MaterialConsumption>('/reports/material-consumption');

export interface OfficialReportPdfPayload {
  locale: 'ar' | 'en';
  title: string;
  subtitle?: string;
  orientation?: 'auto' | 'portrait' | 'landscape';
  summary?: { label: string; value: string }[];
  // align 'end' for numbers and money; width is a relative weight (0.5–6).
  columns: { key: string; label: string; align?: 'start' | 'end'; width?: number }[];
  rows: Record<string, string | number | boolean | null | undefined>[];
  totals?: { label: string; value: string }[];
  // Free text that flows across pages (terms, notes), never truncated.
  sections?: { title: string; body: string }[];
  recordCount?: number;
  truncatedFrom?: number;
  // The server embeds the signatures captured on this record.
  signaturesOf?: { subject: SignatureSubject; subjectId: string };
}

/**
 * Every page of a paginated list, for an export. Sequential, 100 at a time,
 * and capped (the PDF takes at most 2000 rows), so a big list neither floods
 * the API nor builds a document nobody can print.
 */
export async function fetchAllPages<T>(
  fetchPage: (page: number, pageSize: number) => Promise<Paginated<T>>,
  opts: { pageSize?: number; max?: number; onProgress?: (loaded: number, total: number) => void } = {},
): Promise<{ items: T[]; total: number; truncated: boolean }> {
  const pageSize = opts.pageSize ?? 100;
  const max = opts.max ?? 2000;
  const items: T[] = [];
  let total = 0;
  for (let page = 1; ; page += 1) {
    const res = await fetchPage(page, pageSize);
    total = res.total;
    items.push(...res.items);
    opts.onProgress?.(Math.min(items.length, max), total);
    if (items.length >= max || page >= res.totalPages || !res.items.length) break;
  }
  return { items: items.slice(0, max), total, truncated: total > max };
}

/** A customer-facing document rendered by the server from its own data. */
export async function downloadDocumentPdf(kind: 'invoice' | 'quote', id: string, locale: 'ar' | 'en') {
  const path = kind === 'invoice' ? `/invoices/${id}/pdf` : `/quotes/${id}/pdf`;
  const response = await apiFetch(`${path}?locale=${locale}`);
  if (!response.ok) throw new ApiError(await parseError(response), response.status);
  return response.blob();
}

export async function createOfficialReportPdf(payload: OfficialReportPdfPayload) {
  const response = await apiFetch('/reports/pdf', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new ApiError(await parseError(response), response.status);
  return response.blob();
}

// --- re-treatment and costing (§14, §17) ------------------------------------

export const createRetreatment = (input: {
  visitId: string;
  reason: string;
  complaintId?: string;
  technicianId?: string;
}) => postJson<{ id: string; reference: string }>('/retreatments', input);

export interface RetreatmentRow {
  reference: string;
  status: string;
  scheduledAt: string;
  customer: string;
  site: string;
  redoing: string | null;
  complaint: string | null;
  reason: string | null;
  cost: string | null;
  // True when an input had no cost on file, so the figure is a floor.
  costIncomplete: boolean;
}
export const getRetreatments = () =>
  getJson<RetreatmentRow[]>('/reports/retreatments');

export interface ComplaintAnalysis {
  total: number;
  open: number;
  resolvedCount: number;
  averageDaysToResolve: number | null;
  inconsistentDates: number;
  bySeverity: Record<string, number>;
  topRootCauses: { cause: string; count: number }[];
  items: {
    id: string;
    reference: string;
    status: string;
    severity: string;
    subject: string;
    customer: string;
    site: string | null;
    rootCause: string | null;
    correctiveAction: string | null;
    createdAt: string;
    resolvedAt: string | null;
  }[];
}
export const getComplaintAnalysis = (days = 90) => {
  const from = new Date(Date.now() - days * 86_400_000).toISOString();
  return getJson<ComplaintAnalysis>(`/reports/complaints?from=${encodeURIComponent(from)}`);
};

export interface CustomerProfitability {
  customer: { id: string; name: string; code: string };
  revenue: string;
  cost: string;
  contributionMargin: string;
  marginPercent: number | null;
  jobsCosted: number;
  jobsWithMissingCosts: string[];
}
export const getCustomerProfitability = (customerId: string) =>
  getJson<CustomerProfitability>(`/reports/customer-profitability/${customerId}`);

export interface ScopedProfitability extends Omit<CustomerProfitability, 'customer'> {
  subject: { id: string; code: string; name: string };
}
export const getContractProfitability = (contractId: string) =>
  getJson<ScopedProfitability>(`/reports/contract-profitability/${contractId}`);
export const getProjectProfitability = (projectId: string) =>
  getJson<ScopedProfitability>(`/reports/project-profitability/${projectId}`);

// --- accounts -----------------------------------------------------------------

export interface UserRow {
  id: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
  branch: BranchSummary | null;
}
export const getUsers = () => getJson<UserRow[]>('/auth/users');

export const createUser = (input: {
  email: string;
  fullName: string;
  role: string;
  password: string;
  branchId?: string;
}) => postJson<UserRow>('/auth/users', input);

export const updateUser = (
  id: string,
  input: { role?: string; isActive?: boolean; fullName?: string; branchId?: string },
) => patchJson<UserRow>(`/auth/users/${id}`, input);

// --- permissions (نظام الصلاحيات) ---------------------------------------------

export interface PermissionCatalogueEntry {
  key: string;
  module: string;
  action: string;
  /** Pinned to senior management; never grantable. */
  adminOnly: boolean;
  defaultRoles: string[];
}
export const getPermissionCatalogue = () =>
  getJson<PermissionCatalogueEntry[]>('/permissions/catalogue');

export interface RolePermissionsRow {
  role: string;
  /** Senior management: holds everything, not editable. */
  locked: boolean;
  permissions: string[];
  defaults: string[];
}
export const getRolePermissions = () =>
  getJson<RolePermissionsRow[]>('/permissions/roles');
export const updateRolePermissions = (role: string, permissions: string[]) =>
  putJson<RolePermissionsRow>(`/permissions/roles/${role}`, { permissions });
export const resetRolePermissions = (role: string) =>
  postJson<RolePermissionsRow>(`/permissions/roles/${role}/reset`, {});

export type PermissionEffect = 'ALLOW' | 'DENY';
export interface PermissionOverride {
  permission: string;
  effect: PermissionEffect;
  reason?: string | null;
  expiresAt?: string | null;
}
export interface UserPermissions {
  userId: string;
  fullName: string;
  role: string;
  locked: boolean;
  rolePermissions: string[];
  overrides: (PermissionOverride & {
    expired: boolean;
    grantedBy: { id: string; fullName: string } | null;
    updatedAt: string;
  })[];
  effective: string[];
}
export const getUserPermissions = (userId: string) =>
  getJson<UserPermissions>(`/permissions/users/${userId}`);
export const updateUserOverrides = (userId: string, overrides: PermissionOverride[]) =>
  putJson<UserPermissions>(`/permissions/users/${userId}/overrides`, { overrides });

// The account changed is always the caller's own — the server takes the id
// from the token, never from the body.
export const changePassword = (input: {
  currentPassword: string;
  newPassword: string;
}) => postJson<{ success: boolean }>('/auth/change-password', input);

// --- expenses (§2, §17) ------------------------------------------------------

export interface ExpenseRow {
  id: string;
  category: string;
  amount: string;
  incurredOn: string;
  description: string;
  reference: string | null;
  status: string;
  payee: string | null;
  receiptUrl: string | null;
  rejectedReason: string | null;
  paidAt: string | null;
  asset: { id: string; code: string; name: string } | null;
  project: { id: string; reference: string; name: string } | null;
  branch: BranchSummary | null;
  recordedBy: { id: string; fullName: string };
  approvedBy: { id: string; fullName: string } | null;
  paidFrom: { id: string; code: string; name: string } | null;
  campaign?: { id: string; reference: string; name: string } | null;
  branchId?: string | null;
  campaignId?: string | null;
  /**
   * Above the company's approval limit: only senior management can approve
   * it. The server enforces this; the flag lets the list say so up front.
   */
  aboveApprovalLimit?: boolean;
}
export const getExpenses = (page = 1, filters: { status?: string; mine?: boolean } = {}, pageSize = 25) =>
  getJson<Paginated<ExpenseRow>>(
    `/expenses?page=${page}&pageSize=${pageSize}${filters.status ? `&status=${filters.status}` : ''}${filters.mine ? '&mine=true' : ''}`,
  );

export const createExpense = (input: {
  category: string;
  amount: number;
  incurredOn: string;
  description: string;
  assetId?: string;
  projectId?: string;
  branchId?: string;
  reference?: string;
  payee?: string;
  receiptKey?: string;
  paidFromId?: string;
  /** Campaign spend; MARKETING expenses only. */
  campaignId?: string;
}) => postJson<ExpenseRow>('/expenses', input);
/**
 * The submitter revises a pending claim, or resubmits a rejected one: either
 * way it goes back to the approval queue. Null clears an optional field.
 */
export const updateExpense = (
  id: string,
  input: {
    category?: string;
    amount?: number;
    incurredOn?: string;
    description?: string;
    reference?: string | null;
    payee?: string | null;
    branchId?: string | null;
    receiptKey?: string;
    campaignId?: string | null;
  },
) => patchJson<ExpenseRow>(`/expenses/${id}`, input);
export const approveExpense = (id: string) =>
  postJson<ExpenseRow>(`/expenses/${id}/approve`, {});
export const rejectExpense = (id: string, reason: string) =>
  postJson<ExpenseRow>(`/expenses/${id}/reject`, { reason });
export const payExpense = (id: string, input: { treasuryAccountId: string; paidAt?: string }) =>
  postJson<ExpenseRow>(`/expenses/${id}/pay`, input);

export interface RevenueAndExpenses {
  from: string;
  to: string;
  revenue: string;
  expenses: string;
  // Named a surplus, not a profit: overhead is not allocated to jobs.
  operatingSurplus: string;
  byCategory: { category: string; amount: string }[];
  invoiceCount: number;
  expenseCount: number;
}
export const getRevenueAndExpenses = (from?: string) =>
  getJson<RevenueAndExpenses>(
    `/reports/revenue-and-expenses${from ? `?from=${from}` : ''}`,
  );

// --- §17 documents about one record ------------------------------------------
//
// Each of these describes a single record, so they open from the row they
// belong to rather than from the reports page, which is for company-wide
// figures.

export interface InspectionReport {
  reference: string;
  status: string;
  scheduledAt: string;
  completedAt: string | null;
  customer: { id: string; name: string; code: string };
  site: { id: string; name: string; city: string; address: string };
  inspector: { id: string; fullName: string } | null;
  overallSeverity: string | null;
  foodAndWaterSources: string | null;
  entryPoints: string | null;
  hygieneAndStorage: string | null;
  contributingFactors: string | null;
  recommendations: string | null;
  previousTreatment: string | null;
  notes: string | null;
  photoUrls: string[];
  findings: {
    pestEn: string;
    pestAr: string;
    severity: string;
    area: string | null;
    locationNote: string | null;
    evidence: string | null;
  }[];
  id: string;
  signatures: SignatureView[];
}
export const getInspectionReport = (id: string) =>
  getJson<InspectionReport>(`/reports/inspection/${id}`);

export interface ServiceReport {
  reference: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  customer: { id: string; name: string };
  site: { id: string; name: string; city: string };
  service: { nameEn: string; nameAr: string } | null;
  technician: { id: string; fullName: string } | null;
  treatmentNotes: string | null;
  postServiceAdvice: string | null;
  photoCount: number;
  signed: boolean;
  id: string;
  signatures: SignatureView[];
  observations: {
    pestEn: string;
    pestAr: string;
    severity: string;
    locationNote: string | null;
    notes: string | null;
  }[];
  materials: {
    product: string;
    productAr: string;
    batchNo: string;
    quantity: string;
    unit: string;
    dosageNote: string | null;
  }[];
  review: {
    reviewedBy: { id: string; fullName: string } | null;
    reviewedAt: string | null;
    notes: string | null;
  };
  checklist: {
    prompt: string;
    promptAr: string;
    isCritical: boolean;
    result: string;
    note: string | null;
  }[];
  devices?: {
    activeAtSite: number;
    checked: number;
    withActivity: number;
    missing: number;
    damaged: number;
    inaccessible: number;
    baitReplaced: number;
    exceptions: {
      code: string;
      type: string;
      area: string | null;
      condition: string;
      activity: string | null;
      pestEn: string | null;
      pestAr: string | null;
      catchCount: number | null;
      baitConsumedPct: number | null;
      notes: string | null;
    }[];
  };
}
export const getServiceReport = (workOrderId: string) =>
  getJson<ServiceReport>(`/reports/service/${workOrderId}`);

export interface CustomerHistory {
  customer: { id: string; code: string; name: string; type: string };
  totals: {
    sites: number;
    contracts: number;
    complaints: number;
    invoiced: string;
    paid: string;
    outstanding: string;
  };
  sites: { id: string; name: string; city: string; visits: number; inspections: number }[];
  contracts: {
    id: string;
    reference: string;
    status: string;
    startDate: string;
    endDate: string;
    visits: number;
  }[];
  complaints: { reference: string; status: string; subject: string; createdAt: string }[];
}
export const getCustomerHistory = (customerId: string) =>
  getJson<CustomerHistory>(`/reports/customer-history/${customerId}`);

export interface SiteHistory {
  site: { id: string; name: string; city: string; customer: { id: string; name: string } };
  inspections: {
    id: string;
    reference: string;
    status: string;
    scheduledAt: string;
    overallSeverity: string | null;
    pests: { nameEn: string; nameAr: string }[];
  }[];
  visits: {
    id: string;
    reference: string;
    status: string;
    scheduledAt: string;
    service: { nameEn: string; nameAr: string } | null;
    technician: string | null;
    materials: { productEn: string; productAr: string; quantity: string; unit: string }[];
  }[];
  complaints: {
    id: string;
    reference: string;
    status: string;
    severity: string;
    subject: string;
    rootCause: string | null;
    createdAt: string;
  }[];
}

export const getSiteHistory = (siteId: string) =>
  getJson<SiteHistory>(`/reports/site-history/${siteId}`);

export interface ContractVisitsReport {
  contract: {
    id: string;
    reference: string;
    status: string;
    startDate: string;
    endDate: string;
    customer: { id: string; name: string };
    site: { id: string; name: string } | null;
  };
  totals: {
    scheduled: number;
    completed: number;
    missed: number;
    // Null when nothing was scheduled: 0% would read as "served nothing".
    completionRate: number | null;
  };
  visits: {
    reference: string;
    status: string;
    kind: string;
    scheduledAt: string;
    completedAt: string | null;
    reviewedAt: string | null;
    technician: string | null;
    service: string | null;
  }[];
}
export const getContractVisits = (contractId: string) =>
  getJson<ContractVisitsReport>(`/reports/contract-visits/${contractId}`);

// --- attendance (§2) ---------------------------------------------------------

export interface AttendanceDay {
  date: string;
  people: {
    userId: string;
    fullName: string;
    role: string;
    // Null means nobody has recorded them yet — which is not an absence.
    status: string | null;
    checkInAt: string | null;
    checkOutAt: string | null;
    notes: string | null;
  }[];
}
export const getAttendance = (date?: string) =>
  getJson<AttendanceDay>(`/staff/attendance${date ? `?date=${date}` : ''}`);

export const recordAttendance = (input: {
  userId: string;
  date: string;
  status: string;
  notes?: string;
}) => postJson<unknown>('/staff/attendance', input);

// --- warehouse transfer (§11) ------------------------------------------------

export const transferStock = (input: {
  batchId: string;
  toWarehouseId: string;
  quantity: number;
  notes: string;
}) => postJson<unknown>('/inventory/transfer', input);

// --- treatment plans (§6) ---------------------------------------------------

export interface PlanItem {
  id: string;
  order: number;
  kind: string;
  owner: 'COMPANY' | 'CUSTOMER';
  description: string;
  frequency: string | null;
  pestType: { id: string; nameEn: string; nameAr: string } | null;
}
export interface TreatmentPlan {
  id: string;
  reference: string;
  summary: string | null;
  agreedAt: string | null;
  items: PlanItem[];
  inspection: {
    reference: string;
    site: { name: string };
    customer: { name: string };
  };
}
// Returns null when the inspection has no plan yet — an inspection without a
// plan is an ordinary state, not an error.
export const getTreatmentPlan = (inspectionId: string) =>
  getJson<TreatmentPlan | null>(`/inspections/${inspectionId}/plan`);

export const savePlan = (
  inspectionId: string,
  input: {
    summary?: string;
    items: {
      kind: string;
      description: string;
      owner?: string;
      frequency?: string;
    }[];
  },
) => postJson<TreatmentPlan>(`/inspections/${inspectionId}/plan`, input);

export const agreePlan = (inspectionId: string) =>
  postJson<TreatmentPlan>(`/inspections/${inspectionId}/plan/agree`, {});

// --- staff and custody (§13, §11) -------------------------------------------

export interface StaffCredential {
  id: string;
  kind: string;
  name: string;
  issuer: string | null;
  issuedOn: string;
  expiresOn: string | null;
  reference: string | null;
  notes: string | null;
  expired: boolean;
  expiringSoon: boolean;
}
export interface StaffRow {
  id: string;
  fullName: string;
  email: string;
  role: string;
  branch: BranchSummary | null;
  credentials: StaffCredential[];
}
export const getStaff = () => getJson<StaffRow[]>('/staff');

export const addCredential = (input: {
  userId: string;
  kind: string;
  name: string;
  issuedOn: string;
  issuer?: string;
  expiresOn?: string;
  reference?: string;
}) => postJson<StaffCredential>('/staff/credentials', input);

export interface CustodyRow {
  holderId: string;
  holderName: string;
  items: { nameEn: string; nameAr?: string; unit: string; quantity: string }[];
}
export const getCustody = () => getJson<CustodyRow[]>('/inventory/custody');

// --- quality and safety (§15) -----------------------------------------------

export interface ChecklistTemplateRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  purpose: 'SERVICE' | 'QA_AUDIT';
  passMark: number;
  items: {
    id: string;
    order: number;
    promptEn: string;
    promptAr: string;
    isCritical: boolean;
    weight: number;
  }[];
}
export const getChecklistTemplates = () =>
  getJson<ChecklistTemplateRow[]>('/quality/checklist-templates');
/** The supervisor's job-review checklists. */
export const getServiceChecklists = () =>
  getJson<ChecklistTemplateRow[]>('/quality/checklist-templates?purpose=SERVICE');
/** The checklists QA audits are scored on. */
export const getAuditChecklists = () =>
  getJson<ChecklistTemplateRow[]>('/quality/checklist-templates?purpose=QA_AUDIT');

export const createChecklistTemplate = (input: {
  code: string;
  nameEn: string;
  nameAr: string;
  purpose?: 'SERVICE' | 'QA_AUDIT';
  passMark?: number;
  items: { order: number; promptEn: string; promptAr: string; isCritical?: boolean; weight?: number }[];
}) => postJson<ChecklistTemplateRow>('/quality/checklist-templates', input);

// Answers every item at once: the server refuses a partial checklist, since
// one that is half filled but recorded looks complete.
export const submitChecklist = (
  workOrderId: string,
  input: {
    templateId: string;
    answers: { itemId: string; result: string; note?: string }[];
  },
) =>
  postJson<{
    answered: number;
    failedCritical: number;
    failedCriticalItems: { id: string; promptEn: string; promptAr: string }[];
  }>(`/quality/work-orders/${workOrderId}/checklist`, input);

export interface WorkOrderChecklistAnswerRow {
  id: string;
  result: 'PASS' | 'FAIL' | 'NOT_APPLICABLE';
  note: string | null;
  item: { id: string; promptEn: string; promptAr: string; isCritical: boolean };
}
export const getWorkOrderChecklist = (workOrderId: string) =>
  getJson<WorkOrderChecklistAnswerRow[]>(`/quality/work-orders/${workOrderId}/checklist`);

export interface IncidentRow {
  id: string;
  reference: string;
  kind: string;
  severity: string;
  status: string;
  occurredAt: string;
  location: string | null;
  description: string;
  rootCause: string | null;
  correctiveAction: string | null;
  site: { id: string; name: string } | null;
  involves: { id: string; fullName: string } | null;
  reportedBy: { id: string; fullName: string };
}
export const getIncidents = (page = 1, pageSize = 25) =>
  getJson<Paginated<IncidentRow>>(`/quality/incidents?page=${page}&pageSize=${pageSize}`);

export const createIncident = (input: {
  kind: string;
  occurredAt: string;
  description: string;
  severity?: string;
  location?: string;
  siteId?: string;
}) => postJson<IncidentRow>('/quality/incidents', input);

// Both are required by the server, which is the point: an incident register
// that can be emptied without a cause records nothing.
export const closeIncident = (
  id: string,
  input: { rootCause: string; correctiveAction: string },
) => postJson<IncidentRow>(`/quality/incidents/${id}/close`, input);

export const investigateIncident = (id: string) =>
  patchJson<IncidentRow>(`/quality/incidents/${id}/investigate`, {});

// --- global search ----------------------------------------------------------

export interface SearchHit {
  group: string;
  id: string;
  label: string;
  detail: string | null;
}
// The server returns only what the caller's role may open, so the palette
// does not filter results itself.
export const search = (q: string) =>
  getJson<SearchHit[]>(`/search?q=${encodeURIComponent(q)}`);

export interface EchoRequestPayload {
  fullName: string;
  phone: string;
  city: string;
  notes?: string;
}

export interface EchoResponse {
  received: EchoRequestPayload;
  receivedAt: string;
}

export async function postInspectionRequestEcho(
  payload: EchoRequestPayload,
): Promise<EchoResponse> {
  const res = await apiFetch("/health/echo", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}

// --- finance (§16, §17) ------------------------------------------------------
// Money is a string throughout, exactly as the ledger returns it.

export interface LedgerAccountRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
  parentId: string | null;
  isPostable: boolean;
  systemKey: string | null;
  isActive: boolean;
  depth: number;
  balance: string;
  treasury: { id: string; code: string } | null;
  _count: { lines: number };
}
export const getLedgerAccounts = (asOf?: string) =>
  getJson<LedgerAccountRow[]>(`/finance/accounts${asOf ? `?asOf=${asOf}` : ''}`);
export const createLedgerAccount = (input: {
  code: string;
  nameAr: string;
  nameEn: string;
  type: string;
  parentId?: string;
  isPostable?: boolean;
}) => postJson<LedgerAccountRow>('/finance/accounts', input);
export const updateLedgerAccount = (
  id: string,
  input: Partial<{
    code: string;
    nameAr: string;
    nameEn: string;
    type: string;
    parentId: string;
    isPostable: boolean;
    isActive: boolean;
  }>,
) => patchJson<LedgerAccountRow>(`/finance/accounts/${id}`, input);

export interface LedgerLine {
  id: string;
  debit: string;
  credit: string;
  description: string | null;
  balance: string;
  entry: { id: string; reference: string; date: string; sourceType: string } & JournalMemoFields;
  customer: { id: string; name: string } | null;
  supplier: { id: string; name: string } | null;
}
export interface AccountLedger {
  account: LedgerAccountRow;
  from: string;
  to: string;
  opening: string;
  closing: string;
  lines: LedgerLine[];
}
export const getAccountLedger = (id: string, from: string, to: string) =>
  getJson<AccountLedger>(`/finance/accounts/${id}/ledger?from=${from}&to=${to}`);

export interface TreasuryAccountRow {
  id: string;
  code: string;
  name: string;
  kind: 'CASH' | 'BANK';
  bankName: string | null;
  accountNumber: string | null;
  iban: string | null;
  currency: string;
  isActive: boolean;
  branchId: string | null;
  branch: BranchSummary | null;
  ledgerAccount: { id: string; code: string };
  balance: string;
}
export interface TreasuryOption {
  id: string;
  code: string;
  name: string;
  kind: 'CASH' | 'BANK';
}
export const getTreasuryAccounts = () => getJson<TreasuryAccountRow[]>('/finance/treasury');
export const getTreasuryOptions = () => getJson<TreasuryOption[]>('/finance/treasury/options');
export const createTreasuryAccount = (input: {
  code: string;
  name: string;
  kind: string;
  bankName?: string;
  accountNumber?: string;
  iban?: string;
  branchId?: string;
  openingBalance?: number;
  openingDate?: string;
}) => postJson<TreasuryAccountRow>('/finance/treasury', input);
export const updateTreasuryAccount = (
  id: string,
  input: Partial<{
    name: string;
    bankName: string;
    accountNumber: string;
    iban: string;
    branchId: string;
    isActive: boolean;
  }>,
) => patchJson<TreasuryAccountRow>(`/finance/treasury/${id}`, input);
export const transferBetweenTreasury = (input: {
  fromId: string;
  toId: string;
  amount: number;
  date: string;
  memo?: string;
}) => postJson<JournalEntryRow>('/finance/treasury/transfers', input);

export interface TreasuryStatement {
  account: TreasuryAccountRow;
  from: string;
  to: string;
  opening: string;
  inflow: string;
  outflow: string;
  closing: string;
  lines: ({
    id: string;
    date: string;
    reference: string;
    sourceType: string;
    debit: string;
    credit: string;
    balance: string;
  } & JournalMemoFields)[];
}
export const getTreasuryStatement = (id: string, from: string, to: string) =>
  getJson<TreasuryStatement>(`/finance/treasury/${id}/statement?from=${from}&to=${to}`);

/**
 * What an entry is about. A system-posted entry carries a key and its
 * parameters, worded in the reader's language by useJournalMemo() from
 * finance.memo.<key>; `memo` is the English sentence, and the text itself
 * for a manual entry or a transfer with its own note.
 */
export interface JournalMemoFields {
  memo: string;
  memoKey?: string | null;
  memoParams?: Record<string, string> | null;
}

export interface JournalEntryRow extends JournalMemoFields {
  id: string;
  reference: string;
  date: string;
  sourceType: string;
  sourceId: string | null;
  status: 'POSTED' | 'REVERSED';
  total: string;
  postedBy: { id: string; fullName: string } | null;
}
export interface JournalEntryDetail extends Omit<JournalEntryRow, 'total'> {
  reversalOf: { id: string; reference: string } | null;
  reversedBy: { id: string; reference: string } | null;
  lines: {
    id: string;
    debit: string;
    credit: string;
    description: string | null;
    account: { id: string; code: string; nameAr: string; nameEn: string };
    customer: { id: string; name: string } | null;
    supplier: { id: string; name: string } | null;
    branch: { id: string; code: string } | null;
    project: { id: string; reference: string } | null;
  }[];
}
export const getJournals = (
  page = 1,
  filters: { sourceType?: string; q?: string; from?: string; to?: string } = {},
  pageSize = 25,
) =>
  getJson<Paginated<JournalEntryRow>>(
    `/finance/journals?page=${page}&pageSize=${pageSize}${filters.sourceType ? `&sourceType=${filters.sourceType}` : ''}${filters.q ? `&q=${encodeURIComponent(filters.q)}` : ''}${filters.from ? `&from=${filters.from}` : ''}${filters.to ? `&to=${filters.to}` : ''}`,
  );
export const getJournal = (id: string) => getJson<JournalEntryDetail>(`/finance/journals/${id}`);
export const createManualJournal = (input: {
  date: string;
  memo: string;
  lines: { accountId: string; debit?: number; credit?: number; description?: string }[];
}) => postJson<JournalEntryRow>('/finance/journals', input);
export const reverseJournal = (id: string, input: { reason: string; date?: string }) =>
  postJson<JournalEntryRow>(`/finance/journals/${id}/reverse`, input);

export interface FinanceSettings {
  currency: string;
  booksClosedThrough: string | null;
  expenseApprovalLimit: string | null;
}
export const getFinanceSettings = () => getJson<FinanceSettings>('/finance/settings');
export const updateFinanceSettings = (input: {
  booksClosedThrough?: string | null;
  expenseApprovalLimit?: number | null;
}) => patchJson<FinanceSettings>('/finance/settings', input);
export const runFinanceBackfill = () =>
  postJson<{ invoices: number; payments: number; expenses: number; skippedClosed: number }>(
    '/finance/backfill',
    {},
  );

export interface FinanceOverview {
  cashPosition: string;
  treasury: { id: string; code: string; name: string; opening: string; closing: string }[];
  receivables: string;
  receivablesOverdue: string;
  payables: string;
  payablesDueIn7Days: string;
  expensesAwaitingApproval: { count: number; amount: string };
  netProfitMonthToDate: string;
}
export const getFinanceOverview = () => getJson<FinanceOverview>('/finance/overview');

export interface AgingRow {
  id: string;
  name: string;
  notDue: string;
  d1_30: string;
  d31_60: string;
  d61_90: string;
  d90plus: string;
  total: string;
}
export interface AgingReport {
  asOf: string;
  rows: AgingRow[];
  totals: Omit<AgingRow, 'id' | 'name'>;
}
export const getReceivablesAging = (asOf: string) =>
  getJson<AgingReport>(`/finance/receivables/aging?asOf=${asOf}`);
export const getPayablesAging = (asOf: string) =>
  getJson<AgingReport>(`/finance/payables/aging?asOf=${asOf}`);

export interface CustomerStatement {
  customer: { id: string; code: string; name: string; taxNumber: string | null };
  from: string;
  to: string;
  opening: string;
  debits: string;
  credits: string;
  closing: string;
  lines: {
    id: string;
    date: string;
    kind: 'INVOICE' | 'PAYMENT';
    reference: string;
    /** INVOICE: when it falls due (yyyy-mm-dd). */
    dueDate: string | null;
    /** PAYMENT: the payment method code (CASH, BANK_TRANSFER…). */
    method: string | null;
    /** PAYMENT: the invoice it settled. */
    invoiceReference: string | null;
    debit: string;
    credit: string;
    balance: string;
  }[];
}
export const getCustomerStatement = (customerId: string, from: string, to: string) =>
  getJson<CustomerStatement>(
    `/finance/receivables/customers/${customerId}/statement?from=${from}&to=${to}`,
  );

export interface SupplierBillRow {
  id: string;
  reference: string;
  supplierId: string;
  supplierInvoiceNo: string;
  status: string;
  billDate: string;
  dueDate: string;
  subtotal: string;
  taxRate: string;
  taxTotal: string;
  total: string;
  amountPaid: string;
  voidReason: string | null;
  supplier: { id: string; code: string; name: string };
  purchaseOrder: { id: string; reference: string } | null;
}
export interface SupplierBillDetail extends SupplierBillRow {
  notes: string | null;
  attachmentUrl: string | null;
  lines: {
    id: string;
    description: string;
    quantity: string;
    unitCost: string;
    lineTotal: string;
    ledgerAccount: { id: string; code: string; nameAr: string; nameEn: string };
    purchaseOrderLine: { id: string; unitCost: string; product: ProductRow } | null;
  }[];
  allocations: {
    id: string;
    amount: string;
    payment: { id: string; reference: string; paidAt: string; method: string; voidedAt: string | null };
  }[];
}
export interface BillableOrder {
  id: string;
  reference: string;
  supplier: { id: string; name: string; paymentTermsDays: number | null };
  branchId: string | null;
  taxRate: string;
  lines: {
    id: string;
    product: ProductRow;
    description: string | null;
    quantity: string;
    receivedQuantity: string;
    billedQuantity: string;
    unitCost: string;
    billable: string;
  }[];
}
export const getSupplierBills = (page = 1, filters: { status?: string; q?: string } = {}, pageSize = 25) =>
  getJson<Paginated<SupplierBillRow>>(
    `/finance/payables/bills?page=${page}&pageSize=${pageSize}${filters.status ? `&status=${filters.status}` : ''}${filters.q ? `&q=${encodeURIComponent(filters.q)}` : ''}`,
  );
export const getSupplierBill = (id: string) =>
  getJson<SupplierBillDetail>(`/finance/payables/bills/${id}`);
export const getBillableOrder = (purchaseOrderId: string) =>
  getJson<BillableOrder>(`/finance/payables/billable?purchaseOrderId=${purchaseOrderId}`);
export const createSupplierBill = (input: {
  supplierId: string;
  supplierInvoiceNo: string;
  billDate: string;
  dueDate?: string;
  purchaseOrderId?: string;
  taxRate?: number;
  notes?: string;
  attachmentKey?: string;
  lines: {
    description: string;
    purchaseOrderLineId?: string;
    ledgerAccountId?: string;
    quantity: number;
    unitCost: number;
  }[];
}) => postJson<SupplierBillRow>('/finance/payables/bills', input);
export const postSupplierBill = (id: string) =>
  postJson<{ bill: SupplierBillRow; warnings: string[] }>(`/finance/payables/bills/${id}/post`, {});
export const voidSupplierBill = (id: string, reason: string) =>
  postJson<SupplierBillRow>(`/finance/payables/bills/${id}/void`, { reason });

export interface OpenBill {
  id: string;
  reference: string;
  supplierInvoiceNo: string;
  billDate: string;
  dueDate: string;
  total: string;
  amountPaid: string;
  outstanding: string;
}
export const getOpenBills = (supplierId: string) =>
  getJson<OpenBill[]>(`/finance/payables/open-bills?supplierId=${supplierId}`);

export interface SupplierPaymentRow {
  id: string;
  reference: string;
  amount: string;
  method: string;
  paidAt: string;
  externalReference: string | null;
  voidedAt: string | null;
  supplier: { id: string; code: string; name: string };
  treasuryAccount: { id: string; code: string; name: string };
  allocations: {
    id: string;
    amount: string;
    bill: { id: string; reference: string; supplierInvoiceNo: string };
  }[];
}
export const getSupplierPayments = (page = 1, q = '', pageSize = 25) =>
  getJson<Paginated<SupplierPaymentRow>>(
    `/finance/payables/payments?page=${page}&pageSize=${pageSize}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
  );
export const createSupplierPayment = (input: {
  supplierId: string;
  treasuryAccountId: string;
  amount: number;
  method: string;
  paidAt: string;
  externalReference?: string;
  allocations: { billId: string; amount: number }[];
}) => postJson<SupplierPaymentRow>('/finance/payables/payments', input);
export const voidSupplierPayment = (id: string, reason: string) =>
  postJson<SupplierPaymentRow>(`/finance/payables/payments/${id}/void`, { reason });

export interface StatementRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  depth: number;
  isPostable: boolean;
  amount: string;
}
export interface StatementSection {
  rows: StatementRow[];
  total: string;
}
export interface ProfitAndLoss {
  from: string;
  to: string;
  income: StatementSection;
  expenses: StatementSection;
  netProfit: string;
}
export interface BalanceSheet {
  asOf: string;
  assets: StatementSection;
  liabilities: StatementSection;
  equity: StatementSection;
  currentEarnings: string;
  liabilitiesAndEquity: string;
  balanced: boolean;
}
export interface TrialBalance {
  from: string;
  to: string;
  rows: {
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
    type: string;
    debit: string;
    credit: string;
    closingDebit: string;
    closingCredit: string;
  }[];
  totals: { debit: string; credit: string; closingDebit: string; closingCredit: string };
  balanced: boolean;
}
export interface CashFlowSummary {
  from: string;
  to: string;
  collections: string;
  supplierPayments: string;
  expensePayments: string;
  operating: string;
  other: string;
  transfers: string;
  netChange: string;
  opening: string;
  closing: string;
  accounts: { id: string; code: string; name: string; opening: string; closing: string }[];
}
export const getProfitAndLoss = (from: string, to: string) =>
  getJson<ProfitAndLoss>(`/finance/statements/profit-and-loss?from=${from}&to=${to}`);
export const getBalanceSheet = (asOf: string) =>
  getJson<BalanceSheet>(`/finance/statements/balance-sheet?asOf=${asOf}`);
export const getTrialBalance = (from: string, to: string) =>
  getJson<TrialBalance>(`/finance/statements/trial-balance?from=${from}&to=${to}`);
export const getCashFlow = (from: string, to: string) =>
  getJson<CashFlowSummary>(`/finance/statements/cash-flow?from=${from}&to=${to}`);

// --- HR: employees, leave, payroll ---------------------------------------------

async function deleteJson<T>(path: string): Promise<T> {
  const res = await apiFetch(path, { method: 'DELETE' });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}

/** A server-built PDF (payslip, register), fetched with the session. */
export async function downloadPdf(path: string): Promise<Blob> {
  const res = await apiFetch(path);
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.blob();
}

export interface DepartmentRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
  managerId: string | null;
  manager: { id: string; fullName: string } | null;
  _count: { employees: number };
}
export const getDepartments = () => getJson<DepartmentRow[]>('/hr/departments');
export const createDepartment = (input: { code: string; nameAr: string; nameEn: string; managerId?: string }) =>
  postJson<DepartmentRow>('/hr/departments', input);
export const updateDepartment = (
  id: string,
  input: Partial<{ code: string; nameAr: string; nameEn: string; managerId: string; isActive: boolean }>,
) => patchJson<DepartmentRow>(`/hr/departments/${id}`, input);

export interface EmployeeProfile {
  id: string;
  userId: string;
  employeeNo: string;
  nationalId: string | null;
  birthDate: string | null;
  gender: 'MALE' | 'FEMALE' | null;
  phone: string | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  jobTitle: string;
  departmentId: string | null;
  managerId: string | null;
  employmentType: string;
  status: string;
  hireDate: string;
  probationEndsOn: string | null;
  terminationDate: string | null;
  terminationReason: string | null;
  notes: string | null;
  // Present only for callers who hold payroll.manage (or on one's own file).
  basicSalary?: string;
  paymentMethod?: string;
  bankName?: string | null;
  bankAccount?: string | null;
  socialInsuranceNo?: string | null;
  hourlyRate?: string | null;
}
export interface EmployeeRow extends EmployeeProfile {
  user: {
    id: string;
    fullName: string;
    email: string;
    isActive: boolean;
    role: { name: string };
    branch: BranchSummary | null;
  };
  department: { id: string; code: string; nameAr: string; nameEn: string } | null;
  manager: { id: string; fullName: string } | null;
}
export interface EmployeeFilters {
  q?: string;
  departmentId?: string;
  status?: string;
}
export const getEmployees = (page = 1, filters: EmployeeFilters = {}, pageSize = 25) => {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (filters.q) params.set('q', filters.q);
  if (filters.departmentId) params.set('departmentId', filters.departmentId);
  if (filters.status) params.set('status', filters.status);
  return getJson<Paginated<EmployeeRow>>(`/hr/employees?${params}`);
};
export interface UnprofiledUser {
  id: string;
  fullName: string;
  email: string;
  isActive: boolean;
  role: { name: string };
}
export const getUnprofiledUsers = () => getJson<UnprofiledUser[]>('/hr/employees/unprofiled');

export interface LeaveTypeRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  annualDays: string;
  maxCarryOverDays: string;
  isPaid: boolean;
  deductsBalance: boolean;
  requiresDocument: boolean;
  attendanceStatus: 'LEAVE' | 'SICK';
  isActive: boolean;
}
export interface LeaveBalanceRow {
  id: string;
  userId: string;
  leaveTypeId: string;
  year: number;
  entitledDays: string;
  carriedOverDays: string;
  adjustmentDays: string;
  usedDays: string;
  adjustmentNote: string | null;
  remaining: string;
  pending: string;
  leaveType: LeaveTypeRow;
  user: { id: string; fullName: string };
}
export interface LeaveRequestRow {
  id: string;
  reference: string;
  userId: string;
  status: string;
  startDate: string;
  endDate: string;
  halfDay: boolean;
  days: string;
  reason: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  leaveType: { id: string; code: string; nameAr: string; nameEn: string };
  user?: { id: string; fullName: string };
  requestedBy?: { id: string; fullName: string };
  decidedBy: { id: string; fullName: string } | null;
}
export interface PayComponentRow {
  id: string;
  userId: string;
  kind: 'ALLOWANCE' | 'DEDUCTION';
  label: string;
  amount: string;
  startsOn: string | null;
  endsOn: string | null;
  isActive: boolean;
}
export interface PayslipLineRow {
  id: string;
  kind: 'EARNING' | 'DEDUCTION';
  source: 'BASIC' | 'COMPONENT' | 'UNPAID_LEAVE' | 'ABSENCE' | 'MANUAL';
  label: string;
  amount: string;
  order: number;
}
export interface PayslipRow {
  id: string;
  runId: string;
  userId: string;
  employeeNo: string;
  fullName: string;
  jobTitle: string;
  departmentName: string | null;
  basicSalary: string;
  paidDays: number;
  unpaidDays: string;
  grossPay: string;
  totalDeductions: string;
  netPay: string;
  paymentMethod: string;
  lines: PayslipLineRow[];
  run?: { id: string; reference: string; year: number; month: number; status: string };
}
export interface CredentialSummary {
  id: string;
  kind: string;
  name: string;
  issuer: string | null;
  issuedOn: string;
  expiresOn: string | null;
  expired: boolean;
  expiringSoon: boolean;
}
export interface EmployeeFile {
  profile: EmployeeRow;
  credentials: CredentialSummary[];
  balances: LeaveBalanceRow[];
  requests: LeaveRequestRow[];
  payComponents: PayComponentRow[] | null;
  payslips: PayslipRow[] | null;
}
export const getEmployeeFile = (userId: string) => getJson<EmployeeFile>(`/hr/employees/${userId}`);

export interface ProfileInput {
  jobTitle?: string;
  hireDate?: string;
  departmentId?: string;
  managerId?: string;
  employmentType?: string;
  status?: string;
  nationalId?: string;
  birthDate?: string;
  gender?: string;
  phone?: string;
  address?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  probationEndsOn?: string;
  employeeNo?: string;
  notes?: string;
}
export const createEmployeeProfile = (input: ProfileInput & { userId: string; jobTitle: string; hireDate: string }) =>
  postJson<EmployeeProfile>('/hr/employees', input);
export const updateEmployeeProfile = (userId: string, input: ProfileInput) =>
  patchJson<EmployeeProfile>(`/hr/employees/${userId}`, input);
export const updateCompensation = (
  userId: string,
  input: {
    basicSalary: number;
    paymentMethod?: string;
    bankName?: string;
    bankAccount?: string;
    socialInsuranceNo?: string;
    hourlyRate?: number;
  },
) => patchJson<EmployeeProfile & { suggestedHourlyRate: string }>(`/hr/employees/${userId}/compensation`, input);
export const terminateEmployee = (
  userId: string,
  input: { terminationDate: string; reason: string; deactivateAccount?: boolean },
) => postJson<EmployeeProfile>(`/hr/employees/${userId}/terminate`, input);
export const addPayComponent = (
  userId: string,
  input: { kind: string; label: string; amount: number; startsOn?: string; endsOn?: string },
) => postJson<PayComponentRow>(`/hr/employees/${userId}/pay-components`, input);
export const updatePayComponent = (id: string, input: Partial<{ label: string; amount: number; isActive: boolean }>) =>
  patchJson<PayComponentRow>(`/hr/pay-components/${id}`, input);
export const removePayComponent = (id: string) =>
  deleteJson<{ success: boolean; deactivated: boolean }>(`/hr/pay-components/${id}`);

export interface HolidayRow {
  id: string;
  date: string;
  nameAr: string;
  nameEn: string;
}
export interface HrSettings {
  restDays: number[];
  dockAbsence: boolean;
}
export const getLeaveTypes = (all = false) => getJson<LeaveTypeRow[]>(`/hr/leave-types${all ? '?all=true' : ''}`);
export const createLeaveType = (input: Omit<LeaveTypeRow, 'id' | 'isActive' | 'annualDays' | 'maxCarryOverDays'> & { annualDays: number; maxCarryOverDays?: number }) =>
  postJson<LeaveTypeRow>('/hr/leave-types', input);
export const updateLeaveType = (
  id: string,
  input: Partial<Omit<LeaveTypeRow, 'id' | 'code' | 'annualDays' | 'maxCarryOverDays'> & { annualDays: number; maxCarryOverDays: number }>,
) => patchJson<LeaveTypeRow>(`/hr/leave-types/${id}`, input);
export const getHolidays = (year: number) => getJson<HolidayRow[]>(`/hr/holidays?year=${year}`);
export const createHoliday = (input: { date: string; nameAr: string; nameEn: string }) =>
  postJson<HolidayRow>('/hr/holidays', input);
export const deleteHoliday = (id: string) => deleteJson<{ success: boolean }>(`/hr/holidays/${id}`);
export const getHrSettings = () => getJson<HrSettings>('/hr/settings');
export const updateHrSettings = (input: { weeklyRestDays?: number[]; deductUnexcusedAbsence?: boolean }) =>
  patchJson<HrSettings>('/hr/settings', input);

export const getLeaveBalances = (year: number, userId?: string) =>
  getJson<LeaveBalanceRow[]>(`/hr/leave-balances?year=${year}${userId ? `&userId=${userId}` : ''}`);
export const generateLeaveBalances = (year: number) =>
  postJson<{ year: number; created: number }>('/hr/leave-balances/generate', { year });
export const adjustLeaveBalance = (id: string, input: { adjustmentDays: number; adjustmentNote: string }) =>
  patchJson<LeaveBalanceRow>(`/hr/leave-balances/${id}`, input);
export const getLeaveRequests = (page = 1, filters: { status?: string; q?: string } = {}, pageSize = 25) => {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (filters.status) params.set('status', filters.status);
  if (filters.q) params.set('q', filters.q);
  return getJson<Paginated<LeaveRequestRow>>(`/hr/leave-requests?${params}`);
};
export const getLeaveInbox = () => getJson<LeaveRequestRow[]>('/hr/leave-requests/inbox');
export interface LeaveRequestInput {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  halfDay?: boolean;
  reason?: string;
}
export const fileLeaveRequest = (input: LeaveRequestInput & { userId: string }) =>
  postJson<LeaveRequestRow>('/hr/leave-requests', input);
export const approveLeave = (id: string, note?: string) =>
  postJson<LeaveRequestRow & { skippedDays: string[] }>(`/hr/leave-requests/${id}/approve`, { note });
export const rejectLeave = (id: string, note: string) =>
  postJson<LeaveRequestRow>(`/hr/leave-requests/${id}/reject`, { note });
export const cancelLeave = (id: string, note?: string) =>
  postJson<LeaveRequestRow>(`/hr/leave-requests/${id}/cancel`, { note });

export interface MyHr {
  profile:
    | (EmployeeProfile & {
        department: { id: string; code: string; nameAr: string; nameEn: string } | null;
        manager: { id: string; fullName: string } | null;
      })
    | null;
  balances: LeaveBalanceRow[];
  requests: LeaveRequestRow[];
}
export const getMyHr = () => getJson<MyHr>('/hr/me');
export const requestMyLeave = (input: LeaveRequestInput) => postJson<LeaveRequestRow>('/hr/me/leave-requests', input);
export const cancelMyLeave = (id: string) => postJson<LeaveRequestRow>(`/hr/me/leave-requests/${id}/cancel`, {});
export const getMyPayslips = () => getJson<PayslipRow[]>('/hr/me/payslips');

export interface PayrollRunRow {
  id: string;
  reference: string;
  year: number;
  month: number;
  status: string;
  totalGross: string;
  totalDeductions: string;
  totalNet: string;
  headcount: number;
  notes: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  createdBy: { id: string; fullName: string };
  approvedBy: { id: string; fullName: string } | null;
}
export interface PayrollWarning {
  code: 'NO_SALARY' | 'NEGATIVE_NET' | 'SUSPENDED';
  employeeNo: string;
  fullName: string;
}
export interface PayrollRunDetail extends PayrollRunRow {
  payslips: PayslipRow[];
  warnings: PayrollWarning[];
  expense: { id: string; amount: string; paidAt: string | null } | null;
}
export const getPayrollRuns = () => getJson<PayrollRunRow[]>('/hr/payroll-runs');
export const getPayrollRun = (id: string) => getJson<PayrollRunDetail>(`/hr/payroll-runs/${id}`);
export const createPayrollRun = (input: { year: number; month: number; notes?: string }) =>
  postJson<PayrollRunDetail>('/hr/payroll-runs', input);
export const recalculatePayrollRun = (id: string) => postJson<PayrollRunDetail>(`/hr/payroll-runs/${id}/recalculate`, {});
export const addPayslipLine = (runId: string, payslipId: string, input: { kind: string; label: string; amount: number }) =>
  postJson<PayrollRunDetail>(`/hr/payroll-runs/${runId}/payslips/${payslipId}/lines`, input);
export const removePayslipLine = (runId: string, payslipId: string, lineId: string) =>
  deleteJson<PayrollRunDetail>(`/hr/payroll-runs/${runId}/payslips/${payslipId}/lines/${lineId}`);
export const approvePayrollRun = (id: string) => postJson<PayrollRunDetail>(`/hr/payroll-runs/${id}/approve`, {});
export const reopenPayrollRun = (id: string) => postJson<PayrollRunDetail>(`/hr/payroll-runs/${id}/reopen`, {});
export const markPayrollRunPaid = (id: string, input: { treasuryAccountId: string; paidOn?: string }) =>
  postJson<PayrollRunDetail>(`/hr/payroll-runs/${id}/mark-paid`, input);
export const deletePayrollRun = (id: string) => deleteJson<{ success: boolean }>(`/hr/payroll-runs/${id}`);

// --- signatures (§9) ---------------------------------------------------------

export type SignatureSubject = 'CONTRACT' | 'INSPECTION' | 'WORK_ORDER';
export type SignatureParty = 'CUSTOMER' | 'COMPANY' | 'INSPECTOR' | 'TECHNICIAN';
export type SignatureMethod = 'PEN' | 'TOUCH' | 'MOUSE';

export interface SignatureView {
  id: string;
  subject: SignatureSubject;
  party: SignatureParty;
  signerName: string;
  signerTitle: string | null;
  signerUser: { id: string; fullName: string } | null;
  capturedBy: { id: string; fullName: string };
  signedAt: string;
  method: SignatureMethod | null;
  // Inline PNG; null when the stored image could not be read.
  imageDataUrl: string | null;
  imageSha256: string;
  // True when what was signed has changed since; null when not tracked.
  contentChanged: boolean | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export const getSignatures = (subject: SignatureSubject, subjectId: string) =>
  getJson<SignatureView[]>(`/signatures?subject=${subject}&subjectId=${subjectId}`);

export const createSignature = (input: {
  subject: SignatureSubject;
  subjectId: string;
  party: SignatureParty;
  imageDataUrl: string;
  signerName?: string;
  signerTitle?: string;
  method?: SignatureMethod;
  consent: boolean;
}) => postJson<SignatureView>('/signatures', input);

export const voidSignature = (id: string, reason: string) =>
  postJson<SignatureView>(`/signatures/${id}/void`, { reason });

export interface ContractDocument {
  id: string;
  reference: string;
  status: string;
  frequency: string;
  startDate: string;
  endDate: string;
  visitsPerPeriod: number;
  value: string;
  scope: string | null;
  terms: string | null;
  customer: { id: string; code: string; name: string; taxNumber: string | null };
  // The customer's primary contact, offered as the default signer.
  defaultSigner: { name: string; title: string | null } | null;
  site: { id: string; name: string; city: string; address: string };
  services: { code: string; nameEn: string; nameAr: string }[];
  quote: { id: string; reference: string } | null;
  signatures: SignatureView[];
}
export const getContractDocument = (id: string) =>
  getJson<ContractDocument>(`/reports/contract/${id}`);

// --- stock alerts and notifications (§11) --------------------------------------

export type StockAlertKind =
  | 'LOW_STOCK'
  | 'WAREHOUSE_LOW_STOCK'
  | 'EXPIRING'
  | 'EXPIRED'
  | 'NEGATIVE_STOCK'
  | 'LEDGER_DRIFT';
export type StockAlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
export const STOCK_ALERT_KINDS: StockAlertKind[] = [
  'NEGATIVE_STOCK',
  'EXPIRED',
  'LEDGER_DRIFT',
  'LOW_STOCK',
  'WAREHOUSE_LOW_STOCK',
  'EXPIRING',
];

export interface StockAlertRow {
  id: string;
  kind: StockAlertKind;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: StockAlertStatus;
  quantity: string | null;
  threshold: string | null;
  expiryDate: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  acknowledgedAt: string | null;
  acknowledgeNote: string | null;
  resolvedAt: string | null;
  product: { id: string; code: string; nameEn: string; nameAr: string; unit: string };
  warehouse: { id: string; code: string; name: string } | null;
  batch: { id: string; batchNo: string } | null;
  acknowledgedBy: { id: string; fullName: string } | null;
}

export interface StockAlertSummary {
  open: number;
  acknowledged: number;
  byKind: Record<StockAlertKind, number>;
  bySeverity: Record<string, number>;
}

export interface StockAlertFilters {
  status?: StockAlertStatus;
  kind?: StockAlertKind;
  warehouseId?: string;
}

export const getStockAlerts = (page = 1, pageSize = 25, filters: StockAlertFilters = {}) => {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (filters.status) params.set('status', filters.status);
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.warehouseId) params.set('warehouseId', filters.warehouseId);
  return getJson<Paginated<StockAlertRow>>(`/stock-alerts?${params.toString()}`);
};
export const getStockAlertSummary = () => getJson<StockAlertSummary>('/stock-alerts/summary');
export const acknowledgeStockAlert = (id: string, note?: string) =>
  patchJson<StockAlertRow>(`/stock-alerts/${id}/acknowledge`, { note: note || undefined });
export const refreshStockAlerts = () =>
  postJson<{ created: number; resolved: number; open: number }>('/stock-alerts/refresh', {});

export interface StockAlertSettings {
  expiryWarningDays: number;
  stockDigestHour: number | null;
  timezone: string;
}
export const getStockAlertSettings = () => getJson<StockAlertSettings>('/stock-alerts/settings');
export const updateStockAlertSettings = (input: {
  expiryWarningDays?: number;
  stockDigestHour?: number | null;
}) => patchJson<StockAlertSettings>('/stock-alerts/settings', input);

export interface ProductLevelRow {
  warehouse: { id: string; code: string; name: string; kind: string };
  onHand: string;
  reorderLevel: string | null;
  targetLevel: string | null;
}
export const getProductLevels = (productId: string) =>
  getJson<ProductLevelRow[]>(`/inventory/products/${productId}/levels`);
export const putProductLevels = (
  productId: string,
  levels: { warehouseId: string; reorderLevel: number; targetLevel?: number | null }[],
) => putJson<ProductLevelRow[]>(`/inventory/products/${productId}/levels`, { levels });

export interface NotificationParams {
  alertKind?: StockAlertKind;
  severity?: string;
  productNameEn?: string;
  productNameAr?: string;
  unit?: string;
  warehouse?: string;
  batch?: string;
  quantity?: string;
  threshold?: string;
  expiryDate?: string;
  // PORTAL_COMPLAINT: a customer raised a complaint through the portal.
  reference?: string;
  customer?: string;
  subject?: string;
}

export interface NotificationRow {
  id: string;
  kind: 'STOCK_ALERT' | 'PORTAL_COMPLAINT';
  params: NotificationParams | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

export const getNotifications = (page = 1, pageSize = 15, unread = false) =>
  getJson<Paginated<NotificationRow>>(
    `/notifications?page=${page}&pageSize=${pageSize}${unread ? '&unread=true' : ''}`,
  );
export const getUnreadNotificationCount = () =>
  getJson<{ count: number }>('/notifications/unread-count');
export const markNotificationRead = (id: string) =>
  patchJson<{ updated: number }>(`/notifications/${id}/read`, {});
export const markAllNotificationsRead = () =>
  patchJson<{ updated: number }>('/notifications/read-all', {});
export const getNotificationPreferences = () =>
  getJson<{ emailDigest: boolean }>('/notifications/preferences');
export const updateNotificationPreferences = (input: { emailDigest: boolean }) =>
  patchJson<{ emailDigest: boolean }>('/notifications/preferences', input);

// --- monitoring devices (§12: bait stations, traps, light traps) --------------

export const DEVICE_TYPES = [
  'RODENT_BAIT_STATION',
  'RODENT_TRAP',
  'INSECT_LIGHT_TRAP',
  'GLUE_BOARD',
  'PHEROMONE_TRAP',
  'OTHER',
] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];
export const DEVICE_PLACEMENTS = ['INTERNAL', 'EXTERNAL', 'PERIMETER'] as const;
export const DEVICE_CONDITIONS = ['OK', 'DAMAGED', 'MISSING', 'INACCESSIBLE'] as const;
export type DeviceCondition = (typeof DEVICE_CONDITIONS)[number];

export interface MonitoringDeviceRow {
  id: string;
  siteId: string;
  areaId: string | null;
  code: string;
  type: DeviceType;
  placement: string;
  locationNote: string | null;
  latitude: number | null;
  longitude: number | null;
  locationAccuracyM: number | null;
  locatedAt: string | null;
  isActive: boolean;
  installedAt: string;
  retiredAt: string | null;
  notes: string | null;
  lastReadingAt: string | null;
  lastCondition: DeviceCondition | null;
  lastActivity: string | null;
  area: { id: string; name: string; kind: string } | null;
}

export interface DeviceReadingRow {
  id: string;
  workOrderId: string;
  deviceId: string;
  condition: DeviceCondition;
  activity: string | null;
  pestTypeId: string | null;
  catchCount: number | null;
  baitConsumedPct: number | null;
  baitReplaced: boolean;
  deviceReplaced: boolean;
  scanned: boolean;
  notes: string | null;
  recordedAt: string;
}

export interface DeviceHistoryRow extends DeviceReadingRow {
  pestType: { id: string; nameEn: string; nameAr: string } | null;
  recordedBy: { id: string; fullName: string } | null;
  workOrder: {
    id: string;
    reference: string;
    visit: { scheduledAt: string; technician: { id: string; fullName: string } | null };
  };
}

export interface DeviceInput {
  code: string;
  type: string;
  placement?: string;
  areaId?: string | null;
  locationNote?: string;
  notes?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export const getSiteDevices = (siteId: string, active: 'true' | 'false' | 'all' = 'true') =>
  getJson<MonitoringDeviceRow[]>(`/sites/${siteId}/devices?active=${active}`);
export const createSiteDevice = (siteId: string, input: DeviceInput) =>
  postJson<MonitoringDeviceRow>(`/sites/${siteId}/devices`, input);
export const createSiteDevicesBulk = (
  siteId: string,
  input: { type: string; prefix: string; start?: number; count: number; pad?: number; placement?: string; areaId?: string },
) => postJson<MonitoringDeviceRow[]>(`/sites/${siteId}/devices/bulk`, input);
export const updateSiteDevice = (
  siteId: string,
  deviceId: string,
  input: Partial<DeviceInput> & { isActive?: boolean },
) => patchJson<MonitoringDeviceRow>(`/sites/${siteId}/devices/${deviceId}`, input);
export const setDeviceLocation = (
  siteId: string,
  deviceId: string,
  input: { latitude: number; longitude: number; accuracyM?: number },
) => putJson<MonitoringDeviceRow>(`/sites/${siteId}/devices/${deviceId}/location`, input);
export const clearDeviceLocation = (siteId: string, deviceId: string) =>
  deleteJson<MonitoringDeviceRow>(`/sites/${siteId}/devices/${deviceId}/location`);
export const removeSiteDevice = (siteId: string, deviceId: string) =>
  deleteJson<{ success: boolean }>(`/sites/${siteId}/devices/${deviceId}`);
export const getDeviceReadings = (siteId: string, deviceId: string) =>
  getJson<DeviceHistoryRow[]>(`/sites/${siteId}/devices/${deviceId}/readings?take=30`);

export async function downloadDeviceLabels(
  siteId: string,
  input: { locale: 'ar' | 'en'; deviceIds?: string[] },
) {
  const res = await apiFetch(`/sites/${siteId}/devices/labels`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.blob();
}

export interface WorkOrderDeviceChecks {
  workOrder: { id: string; reference: string; status: string };
  site: { id: string; name: string; latitude: number | null; longitude: number | null };
  progress: { total: number; checked: number };
  devices: (MonitoringDeviceRow & {
    reading: (DeviceReadingRow & { pestType: { id: string; nameEn: string; nameAr: string } | null }) | null;
  })[];
}

export interface DeviceReadingInput {
  deviceId: string;
  condition: DeviceCondition;
  activity?: string | null;
  pestTypeId?: string | null;
  catchCount?: number | null;
  baitConsumedPct?: number | null;
  baitReplaced?: boolean;
  deviceReplaced?: boolean;
  scanned?: boolean;
  notes?: string | null;
}

export const getWorkOrderDeviceChecks = (workOrderId: string) =>
  getJson<WorkOrderDeviceChecks>(`/work-orders/${workOrderId}/device-readings`);
export const saveDeviceReadings = (workOrderId: string, readings: DeviceReadingInput[]) =>
  putJson<{ total: number; checked: number }>(`/work-orders/${workOrderId}/device-readings`, { readings });
export const removeDeviceReading = (workOrderId: string, deviceId: string) =>
  deleteJson<{ total: number; checked: number }>(`/work-orders/${workOrderId}/device-readings/${deviceId}`);

export interface DeviceActivityGroup {
  key: string;
  devices: number;
  readings: number;
  activeReadings: number;
  activityRate: number;
}

export interface DeviceActivityReport {
  site: { id: string; name: string; city: string; customer: { id: string; name: string } };
  window: { from: string; to: string };
  totals: {
    devices: number;
    checked: number;
    readings: number;
    activeReadings: number;
    activityRate: number;
    missing: number;
    damaged: number;
    inaccessible: number;
    baitReplaced: number;
  };
  byType: DeviceActivityGroup[];
  byArea: DeviceActivityGroup[];
  devices: {
    id: string;
    code: string;
    type: string;
    area: string | null;
    isActive: boolean;
    readings: number;
    activeReadings: number;
    maxActivity: string | null;
    lastReadingAt: string | null;
    lastCondition: string | null;
    avgBaitConsumedPct: number | null;
    totalCatch: number;
  }[];
  visits: {
    workOrderId: string;
    reference: string;
    date: string;
    checked: number;
    active: number;
    activityRate: number;
  }[];
}

export const getDeviceActivityReport = (siteId: string, from?: string, to?: string) =>
  getJson<DeviceActivityReport>(
    `/reports/device-activity/${siteId}${from || to ? `?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : ''}`,
  );

// --- calendar (التقويم المتكامل) ----------------------------------------------

export const CALENDAR_SOURCES = [
  'VISIT',
  'INSPECTION',
  'CONTRACT_RENEWAL',
  'LEAVE',
  'CREDENTIAL_EXPIRY',
  'EVENT',
] as const;
export type CalendarSource = (typeof CALENDAR_SOURCES)[number];
export type CalendarItemType =
  | 'VISIT'
  | 'WORK_ORDER'
  | 'INSPECTION'
  | 'CONTRACT_RENEWAL'
  | 'LEAVE'
  | 'CREDENTIAL_EXPIRY'
  | 'EVENT'
  | 'TASK';
export const CALENDAR_EVENT_KINDS = ['MEETING', 'TRAINING', 'TASK', 'REMINDER', 'HOLIDAY', 'OTHER'] as const;

export interface CalendarItem {
  id: string;
  type: CalendarItemType;
  entityId: string;
  title: string;
  reference?: string | null;
  start: string;
  end: string;
  allDay: boolean;
  status?: string | null;
  priority?: string | null;
  technician?: { id: string; fullName: string } | null;
  team?: { id: string; name: string } | null;
  site?: { id: string; name: string; city: string } | null;
  href: string;
  editable: boolean;
  meta: {
    kind?: string;
    durationMinutes?: number;
    visit?: VisitRow;
    description?: string | null;
    location?: string | null;
    completedAt?: string | null;
    createdBy?: { id: string; fullName: string };
    assigneeId?: string | null;
    teamId?: string | null;
    branchId?: string | null;
    siteId?: string | null;
    canComplete?: boolean;
    leaveType?: { code: string; nameAr: string; nameEn: string };
    days?: string;
    halfDay?: boolean;
    attendanceStatus?: string;
    frequency?: string;
    daysLeft?: number;
  };
}

export interface CalendarFeed {
  from: string;
  to: string;
  sources: CalendarSource[];
  items: CalendarItem[];
  truncated: boolean;
}

export interface CalendarFilters {
  from: string;
  to: string;
  sources?: CalendarSource[];
  branchId?: string;
  teamId?: string;
  technicianId?: string;
  includeCancelled?: boolean;
}

export const getCalendar = (f: CalendarFilters) => {
  const params = new URLSearchParams({ from: f.from, to: f.to });
  if (f.sources?.length) params.set('sources', f.sources.join(','));
  if (f.branchId) params.set('branchId', f.branchId);
  if (f.teamId) params.set('teamId', f.teamId);
  if (f.technicianId) params.set('technicianId', f.technicianId);
  if (f.includeCancelled) params.set('includeCancelled', 'true');
  return getJson<CalendarFeed>(`/calendar?${params}`);
};

export interface CalendarEventInput {
  title: string;
  kind?: string;
  description?: string | null;
  location?: string | null;
  startsAt: string;
  endsAt: string;
  allDay?: boolean;
  assigneeId?: string | null;
  teamId?: string | null;
  branchId?: string | null;
  siteId?: string | null;
}

export const createCalendarEvent = (input: CalendarEventInput) =>
  postJson<{ id: string }>('/calendar/events', input);
export const updateCalendarEvent = (id: string, input: Partial<CalendarEventInput> & { completed?: boolean }) =>
  patchJson<{ id: string }>(`/calendar/events/${id}`, input);
export const deleteCalendarEvent = (id: string) =>
  deleteJson<{ success: boolean }>(`/calendar/events/${id}`);

export const updateInspection = (
  id: string,
  input: { scheduledAt?: string; durationMinutes?: number; inspectorId?: string },
) => patchJson<InspectionRow>(`/inspections/${id}`, input);

export interface ReferenceTeam {
  id: string;
  name: string;
  members: { user: { id: string; fullName: string } }[];
}
/** Teams for pickers and filters, readable by any signed-in user (unlike /teams). */
export const getReferenceTeams = () => getJson<ReferenceTeam[]>('/reference-data/teams');

// --- marketing and leads (نظام التسويق والإعلانات) ----------------------------

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

type UserRef = { id: string; fullName: string };

export interface CampaignRow {
  id: string;
  reference: string;
  name: string;
  channel: string;
  status: string;
  objective: string | null;
  targetAudience: string | null;
  startDate: string;
  endDate: string | null;
  budget: string;
  branchId: string | null;
  ownerId: string | null;
  owner: UserRef | null;
  branch: { id: string; nameAr: string; nameEn: string } | null;
  spend: string;
  budgetUsedPct: number | null;
  leadCount: number;
  wonCount: number;
  costPerLead: string | null;
  _count?: { ads: number };
}

export interface AdRow {
  id: string;
  campaignId: string;
  name: string;
  channel: string | null;
  placement: string | null;
  url: string | null;
  trackingCode: string | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
  impressions: number;
  clicks: number;
  ctrPct?: number | null;
  leads?: number;
}

export interface CampaignDetail extends CampaignRow {
  createdBy: UserRef;
  ads: AdRow[];
  leads: {
    id: string;
    reference: string;
    contactName: string;
    companyName: string | null;
    status: string;
    createdAt: string;
    assignedTo: UserRef | null;
  }[];
  expenses: {
    id: string;
    amount: string;
    incurredOn: string;
    description: string;
    status: string;
    reference: string | null;
    payee: string | null;
    recordedBy: UserRef;
  }[];
}

export interface CampaignInput {
  name: string;
  channel: string;
  objective?: string;
  targetAudience?: string;
  startDate: string;
  endDate?: string;
  budget?: number;
  branchId?: string;
  ownerId?: string;
  status?: string;
}

export interface AdInput {
  name: string;
  channel?: string;
  placement?: string;
  url?: string;
  trackingCode?: string;
  status?: string;
  impressions?: number;
  clicks?: number;
}

export const getCampaigns = (
  page = 1,
  filters: { q?: string; status?: string; channel?: string } = {},
  pageSize = 25,
) => getJson<Paginated<CampaignRow>>(`/marketing/campaigns${qs({ page, pageSize, ...filters })}`);
export const getCampaign = (id: string) => getJson<CampaignDetail>(`/marketing/campaigns/${id}`);
export const createCampaign = (input: CampaignInput) =>
  postJson<CampaignRow>('/marketing/campaigns', input);
export const updateCampaign = (id: string, input: Partial<CampaignInput>) =>
  patchJson<CampaignRow>(`/marketing/campaigns/${id}`, input);
export const createAd = (campaignId: string, input: AdInput) =>
  postJson<AdRow>(`/marketing/campaigns/${campaignId}/ads`, input);
export const updateAd = (id: string, input: Partial<AdInput>) =>
  patchJson<AdRow>(`/marketing/ads/${id}`, input);
export const deleteAd = (id: string) => deleteJson<{ success: boolean }>(`/marketing/ads/${id}`);

export interface LeadRow {
  id: string;
  reference: string;
  contactName: string;
  companyName: string | null;
  phone: string;
  email: string | null;
  city: string | null;
  address: string | null;
  customerType: string | null;
  facilityType: string | null;
  interest: string | null;
  estimatedValue: string | null;
  source: string;
  referredBy: string | null;
  status: string;
  lostReason: string | null;
  lostNote: string | null;
  assignedToId: string | null;
  customerId: string | null;
  campaignId: string | null;
  nextFollowUpAt: string | null;
  createdAt: string;
  assignedTo: UserRef | null;
  campaign: { id: string; reference: string; name: string } | null;
  ad: { id: string; name: string } | null;
  customer: { id: string; code: string; name: string } | null;
}

export interface MarketingActivityRow {
  id: string;
  kind: string;
  occurredAt: string;
  durationMinutes: number | null;
  location: string | null;
  latitude: string | null;
  longitude: string | null;
  outcome: string | null;
  notes: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  user: UserRef;
  lead?: { id: string; reference: string; contactName: string } | null;
  campaign?: { id: string; reference: string; name: string } | null;
}

export interface LeadDetail extends LeadRow {
  createdBy: UserRef;
  branch: { id: string; nameAr: string; nameEn: string } | null;
  activities: MarketingActivityRow[];
  quotes: { id: string; reference: string; status: string; total: string; createdAt: string }[];
}

export interface LeadInput {
  contactName: string;
  companyName?: string;
  phone: string;
  email?: string;
  city?: string;
  address?: string;
  customerType?: string;
  facilityType?: string;
  interest?: string;
  estimatedValue?: number;
  source: string;
  referredBy?: string;
  campaignId?: string;
  adId?: string;
  assignedToId?: string;
  branchId?: string;
  nextFollowUpAt?: string;
}

export interface LeadFilters {
  q?: string;
  status?: string;
  source?: string;
  campaignId?: string;
  mine?: boolean;
  due?: 'today' | 'overdue';
}

export interface LeadPipeline {
  counts: Record<string, number>;
  total: number;
  overdue: number;
  dueToday: number;
}

export interface DuplicateMatches {
  leads: { id: string; reference: string; contactName: string; status: string; assignedTo: UserRef | null }[];
  customers: { id: string; code: string; name: string }[];
}

export interface ActivityInput {
  kind: string;
  occurredAt?: string;
  durationMinutes?: number;
  location?: string;
  latitude?: number;
  longitude?: number;
  outcome?: string;
  notes?: string;
  campaignId?: string;
  nextFollowUpAt?: string | null;
}

export const getLeads = (page = 1, filters: LeadFilters = {}, pageSize = 25) =>
  getJson<Paginated<LeadRow>>(
    `/leads${qs({ page, pageSize, ...filters, mine: filters.mine ? 'true' : undefined })}`,
  );
export const getLeadPipeline = (mine = false) =>
  getJson<LeadPipeline>(`/leads/pipeline${qs({ mine: mine ? 'true' : undefined })}`);
export const getLead = (id: string) => getJson<LeadDetail>(`/leads/${id}`);
export const findLeadDuplicates = (phone: string, excludeId?: string) =>
  getJson<DuplicateMatches>(`/leads/duplicates${qs({ phone, excludeId })}`);
export const createLead = (input: LeadInput) => postJson<LeadRow>('/leads', input);
export const updateLead = (id: string, input: Partial<LeadInput>) =>
  patchJson<LeadRow>(`/leads/${id}`, input);
export const changeLeadStatus = (
  id: string,
  input: { status: string; lostReason?: string; note?: string },
) => patchJson<LeadRow>(`/leads/${id}/status`, input);
export const assignLead = (id: string, assignedToId: string) =>
  patchJson<LeadRow>(`/leads/${id}/assign`, { assignedToId });
export const logLeadActivity = (id: string, input: ActivityInput) =>
  postJson<MarketingActivityRow>(`/leads/${id}/activities`, input);
export const convertLead = (
  id: string,
  input:
    | { customerId: string }
    | {
        customer: { name: string; type: string; taxNumber?: string };
        site?: { name: string; address: string; city: string; facilityType?: string; branchId?: string };
      },
) =>
  postJson<{ lead: LeadRow; customer: { id: string; code: string; name: string } }>(
    `/leads/${id}/convert`,
    input,
  );
export const deleteLead = (id: string) => deleteJson<{ success: boolean }>(`/leads/${id}`);

export const getMarketingActivities = (
  page = 1,
  filters: { userId?: string; kind?: string; campaignId?: string; from?: string; to?: string } = {},
  pageSize = 25,
) =>
  getJson<Paginated<MarketingActivityRow>>(`/marketing/activities${qs({ page, pageSize, ...filters })}`);
export const logMarketingActivity = (input: ActivityInput) =>
  postJson<MarketingActivityRow>('/marketing/activities', input);

export interface MarketingKpis {
  from: string | null;
  to: string | null;
  leads: number;
  funnel: { contacted: number; qualified: number; quoted: number; won: number; lost: number };
  byStatus: Record<string, number>;
  conversionRate: number | null;
  qualificationRate: number | null;
  spend: string;
  unattributedSpend: string | null;
  costPerLead: string | null;
  costPerAcquisition: string | null;
  bookedValue: string;
  invoicedRevenue: string;
  roiPct: number | null;
  bookedRoiPct: number | null;
  avgDaysToWin: number | null;
  bySource: { source: string; leads: number; won: number }[];
  byChannel: { channel: string; spend: string; leads: number; won: number; costPerLead: string | null }[];
}

export interface CampaignPerformance extends MarketingKpis {
  ads: {
    id: string;
    name: string;
    status: string;
    impressions: number;
    clicks: number;
    ctrPct: number | null;
    leads: number;
    won: number;
  }[];
}

export interface TeamPerformanceRow {
  user: { id: string; fullName: string; role: string };
  leadsAssigned: number;
  won: number;
  activities: number;
  byKind: Record<string, number>;
  visits: number;
  conversionRate: number | null;
  bookedValue: string;
  target: { leadsTarget: number; wonTarget: number; visitsTarget: number; revenueTarget: string } | null;
  achievement: { leads: number | null; won: number | null; visits: number | null; revenue: number | null } | null;
}

export const getMarketingKpis = (filters: { from?: string; to?: string; campaignId?: string; channel?: string } = {}) =>
  getJson<MarketingKpis>(`/marketing/kpis${qs(filters)}`);
export const getCampaignPerformance = (id: string) =>
  getJson<CampaignPerformance>(`/marketing/campaigns/${id}/performance`);
export const getTeamPerformance = (month?: string) =>
  getJson<{ month: string; rows: TeamPerformanceRow[] }>(`/marketing/team-performance${qs({ month })}`);
export const setMarketingTarget = (input: {
  userId: string;
  month: string;
  leadsTarget: number;
  wonTarget: number;
  visitsTarget: number;
  revenueTarget: number;
}) => putJson<{ id: string }>('/marketing/targets', input);

export interface Marketer {
  id: string;
  fullName: string;
  role: { name: string };
}
export const getMarketers = () => getJson<Marketer[]>('/reference-data/marketers');

// --- inspection & quality assurance (قسم التفتيش وضمان الجودة) ----------------

export interface QualityAuditRow {
  id: string;
  reference: string;
  kind: string;
  status: string;
  outcome: string | null;
  scorePercent: string | null;
  passMark: number;
  criticalFailures: number;
  scheduledAt: string;
  startedAt: string | null;
  completedAt: string | null;
  auditorId: string;
  auditeeId: string | null;
  cancelReason: string | null;
  template: { id: string; code: string; nameEn: string; nameAr: string };
  site: { id: string; name: string; city: string } | null;
  workOrder: { id: string; reference: string } | null;
  auditor: UserRef;
  auditee: UserRef | null;
  _count?: { nonConformances: number };
}

export interface QualityAuditDetail extends Omit<QualityAuditRow, 'template'> {
  template: ChecklistTemplateRow;
  branch: { id: string; nameAr: string; nameEn: string } | null;
  customerRating: number | null;
  summary: string | null;
  photoUrls: string[];
  answers: {
    id: string;
    itemId: string;
    result: 'PASS' | 'FAIL' | 'NOT_APPLICABLE';
    note: string | null;
    photoUrls: string[];
    item: { id: string; order: number; promptEn: string; promptAr: string; isCritical: boolean; weight: number };
  }[];
  nonConformances: {
    id: string;
    reference: string;
    title: string;
    status: string;
    severity: string;
    checklistItem?: { promptEn: string; promptAr: string } | null;
  }[];
}

export interface AuditCandidate {
  workOrderId: string;
  reference: string;
  completedAt: string | null;
  site: { id: string; name: string; city: string };
  technician: UserRef | null;
  retreatment: boolean;
  severeFindings: number;
  openComplaints: number;
  technicianAudits90d: number;
  reasons: string[];
  risk: number;
}

export interface AuditInput {
  kind: string;
  templateId: string;
  scheduledAt: string;
  workOrderId?: string;
  siteId?: string;
  auditorId?: string;
}

export interface AuditSubmission {
  answers: { itemId: string; result: string; note?: string; photoUrls?: string[]; raiseNcr?: boolean }[];
  summary?: string;
  customerRating?: number;
  photoUrls?: string[];
}

export const getQualityAudits = (
  page = 1,
  filters: { status?: string; kind?: string; mine?: boolean; q?: string } = {},
  pageSize = 25,
) =>
  getJson<Paginated<QualityAuditRow>>(
    `/quality/audits${qs({ page, pageSize, ...filters, mine: filters.mine ? 'true' : undefined })}`,
  );
export const getQualityAudit = (id: string) => getJson<QualityAuditDetail>(`/quality/audits/${id}`);
export const getAuditCandidates = (days = 14, limit = 20) =>
  getJson<AuditCandidate[]>(`/quality/audit-candidates${qs({ days, limit })}`);
export const createQualityAudit = (input: AuditInput) => postJson<QualityAuditRow>('/quality/audits', input);
export const startQualityAudit = (id: string) => postJson<QualityAuditRow>(`/quality/audits/${id}/start`, {});
export const submitQualityAudit = (id: string, input: AuditSubmission) =>
  postJson<{
    score: number;
    outcome: string;
    criticalFailures: number;
    raisedNcrs: { id: string; reference: string }[];
  }>(`/quality/audits/${id}/submit`, input);
export const cancelQualityAudit = (id: string, reason: string) =>
  postJson<QualityAuditRow>(`/quality/audits/${id}/cancel`, { reason });

export interface NonConformanceRow {
  id: string;
  reference: string;
  source: string;
  status: string;
  severity: string;
  title: string;
  description: string;
  ownerId: string | null;
  dueDate: string | null;
  rootCause: string | null;
  rootCauseCategory: string | null;
  closureNote: string | null;
  closedAt: string | null;
  createdAt: string;
  site: { id: string; name: string } | null;
  owner: UserRef | null;
  raisedBy: UserRef;
  audit: { id: string; reference: string } | null;
  workOrder: { id: string; reference: string } | null;
  complaint: { id: string; reference: string; subject: string } | null;
  incident: { id: string; reference: string; kind: string } | null;
  /** Set when raised from a failed audit item; see ncrTitle(). */
  checklistItem?: { id: string; promptEn: string; promptAr: string } | null;
  _count?: { actions: number };
}

export interface CorrectiveActionRow {
  id: string;
  reference: string;
  nonConformanceId: string;
  kind: string;
  status: string;
  description: string;
  ownerId: string;
  dueDate: string;
  startedAt: string | null;
  completedAt: string | null;
  completionNote: string | null;
  evidenceUrls: string[];
  verifiedAt: string | null;
  verificationNote: string | null;
  reopenedCount: number;
  owner: UserRef;
  verifiedBy: UserRef | null;
  nonConformance?: { id: string; reference: string; title: string; status: string };
  retreatmentVisit: { id: string; reference: string } | null;
}

export interface NonConformanceDetail extends NonConformanceRow {
  closedBy: UserRef | null;
  checklistItem: { id: string; promptEn: string; promptAr: string } | null;
  actions: CorrectiveActionRow[];
  closeBlockers: string[];
}

export interface NcrInput {
  source: string;
  title: string;
  description: string;
  severity?: string;
  siteId?: string;
  workOrderId?: string;
  complaintId?: string;
  incidentId?: string;
  ownerId?: string;
  dueDate?: string;
}

export const getNonConformances = (
  page = 1,
  filters: { status?: string; source?: string; overdue?: boolean; open?: boolean; q?: string } = {},
  pageSize = 25,
) =>
  getJson<Paginated<NonConformanceRow>>(
    `/quality/non-conformances${qs({
      page,
      pageSize,
      ...filters,
      overdue: filters.overdue ? 'true' : undefined,
      open: filters.open ? 'true' : undefined,
    })}`,
  );
export const getNonConformance = (id: string) =>
  getJson<NonConformanceDetail>(`/quality/non-conformances/${id}`);
export const createNonConformance = (input: NcrInput) =>
  postJson<NonConformanceRow>('/quality/non-conformances', input);
export const updateNonConformance = (
  id: string,
  input: { ownerId?: string; dueDate?: string; severity?: string; rootCause?: string; rootCauseCategory?: string },
) => patchJson<NonConformanceRow>(`/quality/non-conformances/${id}`, input);
export const closeNonConformance = (id: string, closureNote: string) =>
  postJson<NonConformanceRow>(`/quality/non-conformances/${id}/close`, { closureNote });
export const cancelNonConformance = (id: string, reason: string) =>
  postJson<NonConformanceRow>(`/quality/non-conformances/${id}/cancel`, { reason });

export const createCorrectiveAction = (
  ncrId: string,
  input: { kind: string; description: string; ownerId: string; dueDate: string },
) => postJson<CorrectiveActionRow>(`/quality/non-conformances/${ncrId}/actions`, input);
export const getCorrectiveActions = (
  page = 1,
  filters: { status?: string; mine?: boolean; overdue?: boolean; open?: boolean } = {},
  pageSize = 25,
) =>
  getJson<Paginated<CorrectiveActionRow>>(
    `/quality/actions${qs({
      page,
      pageSize,
      status: filters.status,
      mine: filters.mine ? 'true' : undefined,
      overdue: filters.overdue ? 'true' : undefined,
      open: filters.open ? 'true' : undefined,
    })}`,
  );
export const updateCorrectiveAction = (
  id: string,
  input: { ownerId?: string; dueDate?: string; description?: string },
) => patchJson<CorrectiveActionRow>(`/quality/actions/${id}`, input);
export const startCorrectiveAction = (id: string) =>
  postJson<CorrectiveActionRow>(`/quality/actions/${id}/start`, {});
export const completeCorrectiveAction = (id: string, input: { completionNote: string; evidenceUrls?: string[] }) =>
  postJson<CorrectiveActionRow>(`/quality/actions/${id}/complete`, input);
export const verifyCorrectiveAction = (id: string, input: { accepted: boolean; note: string }) =>
  postJson<CorrectiveActionRow>(`/quality/actions/${id}/verify`, input);
export const cancelCorrectiveAction = (id: string, reason: string) =>
  postJson<CorrectiveActionRow>(`/quality/actions/${id}/cancel`, { reason });

export interface QualityKpis {
  from: string;
  to: string;
  audits: {
    planned: number;
    completed: number;
    overdue: number;
    cancelled: number;
    planAdherence: number | null;
    coverage: number | null;
    auditedWorkOrders: number;
    completedWorkOrders: number;
    averageScore: number | null;
    passRate: number | null;
    conditionalRate: number | null;
    failRate: number | null;
    criticalFailures: number;
  };
  ncr: {
    raised: number;
    raisedBySource: Record<string, number>;
    open: number;
    openBySeverity: Record<string, number>;
    overdue: number;
    averageDaysToClose: number | null;
    byRootCauseCategory: Record<string, number>;
  };
  capa: {
    open: number;
    overdue: number;
    completedOnTimeRate: number | null;
    firstTimeEffectiveRate: number | null;
    averageDaysOverdue: number | null;
  };
  byTechnician: { technician: UserRef; audits: number; averageScore: number | null; fails: number }[];
  topFailingItems: {
    itemId: string;
    templateCode: string | null;
    promptEn: string;
    promptAr: string;
    isCritical: boolean;
    failures: number;
  }[];
  service: {
    completedVisits: number;
    complaints: number;
    complaintsPer100Visits: number | null;
    retreatments: number;
    retreatmentRate: number | null;
    incidents: number;
    incidentsByKind: Record<string, number>;
  };
}
export const getQualityKpis = (from?: string) =>
  getJson<QualityKpis>(`/quality/kpis${qs({ from })}`);

export interface QualityOwner {
  id: string;
  fullName: string;
  role: { name: string };
}
export const getQualityOwners = () => getJson<QualityOwner[]>('/reference-data/quality-owners');

export async function uploadQualityEvidence(file: File): Promise<UploadedPhoto> {
  return uploadPhoto(file, '/uploads/quality-evidence');
}

// --- reports center (§17) -----------------------------------------------------

export type ReportColumnType = 'text' | 'number' | 'money' | 'percent' | 'date' | 'enum' | 'quantity';
export type ReportFilterKind =
  | 'range'
  | 'asOf'
  | 'branch'
  | 'customer'
  | 'site'
  | 'technician'
  | 'pest'
  | 'warehouse';

export interface ReportCatalogue {
  /** Set for a branch-bound account: its reports are limited to this branch. */
  lockedBranchId: string | null;
  reports: { key: string; category: string; filters: ReportFilterKind[] }[];
}

export interface ReportFilters {
  from?: string;
  to?: string;
  groupBy?: string;
  asOf?: string;
  branchId?: string;
  customerId?: string;
  siteId?: string;
  technicianId?: string;
  pestTypeId?: string;
  warehouseId?: string;
}

export interface ReportResult {
  key: string;
  generatedAt: string;
  window: { from: string; to: string; groupBy: 'day' | 'week' | 'month' } | null;
  asOf: string | null;
  currency: string;
  summary: { key: string; type: ReportColumnType; value: string | number | null; enum?: string }[];
  chart: {
    kind: 'bar' | 'stacked' | 'line';
    axis: 'time' | 'text' | 'enum';
    axisEnum?: string;
    seriesEnum?: string;
    valueType?: 'number' | 'money' | 'percent';
    series: string[];
    points: { bucket: string; values: Record<string, number> }[];
  } | null;
  columns: { key: string; type: ReportColumnType; enum?: string }[];
  rows: Record<string, string | number | null>[];
  totalRows: number;
  truncated: boolean;
  warnings: { code: string; count: number }[];
}

export interface ReportExportLabels {
  title: string;
  subtitle?: string;
  columns: Record<string, string>;
  summary?: Record<string, string>;
  enums?: Record<string, Record<string, string>>;
  /** Chart series names, for the PDF's bar chart. */
  series?: Record<string, string>;
}

function reportQuery(filters: ReportFilters, locale: string) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  params.set('locale', locale === 'ar' ? 'ar' : 'en');
  return params.toString();
}

export const getReportCatalogue = () => getJson<ReportCatalogue>('/reports/center');
export const getReport = (key: string, filters: ReportFilters, locale: string) =>
  getJson<ReportResult>(`/reports/center/${encodeURIComponent(key)}?${reportQuery(filters, locale)}`);

/** A report file (CSV or PDF), built on the server from its own run of the report. */
export async function exportReport(
  key: string,
  body: { format: 'csv' | 'pdf'; locale: 'ar' | 'en'; filters: ReportFilters; labels: ReportExportLabels },
): Promise<Blob> {
  const res = await apiFetch(`/reports/center/${encodeURIComponent(key)}/export`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.blob();
}

// --- customer 360 and the employee dashboard (§14, §18) -----------------------

export interface CustomerOverview {
  customer: {
    id: string;
    code: string;
    name: string;
    type: string;
    taxNumber: string | null;
    isActive: boolean;
    createdAt: string;
    paymentTermsDays: number | null;
    primaryContact: { name: string; phone: string; email: string | null; role: string | null } | null;
  };
  kpis: {
    activeSites: number;
    activeContracts: number;
    activeContractValue: string;
    nextRenewalDate: string | null;
    upcomingVisits30d: number;
    visits90d: { scheduled: number; completed: number; missed: number; completionRate: number | null };
    reworkVisits12m: number;
    openComplaints: number;
    complaints12m: number;
    avgDaysToResolve: number | null;
  };
  monthly: { month: string; completed: number; missed: number; complaints: number }[];
  pestTrend: {
    pestTypeId: string;
    nameAr: string;
    nameEn: string;
    total: number;
    months: { month: string; count: number; maxSeverity: string | null }[];
  }[];
  upcoming: {
    id: string;
    reference: string;
    scheduledAt: string;
    status: string;
    kind: string;
    site: { name: string };
    technician: { fullName: string } | null;
    serviceType: { nameAr: string; nameEn: string } | null;
  }[];
  timeline: {
    at: string;
    kind: 'VISIT' | 'INSPECTION' | 'COMPLAINT' | 'INVOICE' | 'PAYMENT' | 'CONTRACT';
    reference: string;
    label: string;
    status: string | null;
    amount: string | null;
  }[];
  finance: {
    invoiced: string;
    paid: string;
    outstanding: string;
    overdue: string;
    avgDaysToPay: number | null;
    lastPaymentAt: string | null;
  } | null;
}

export const getCustomerOverview = (id: string) =>
  getJson<CustomerOverview>(`/customers/${encodeURIComponent(id)}/overview`);

const byCustomer = (customerId: string) => `&customerId=${encodeURIComponent(customerId)}`;
export const getCustomerContracts = (customerId: string, page = 1) =>
  getJson<Paginated<ContractRow>>(`/contracts?page=${page}&pageSize=10${byCustomer(customerId)}`);
export const getCustomerVisits = (customerId: string, page = 1) =>
  getJson<Paginated<VisitRow>>(`/visits?page=${page}&pageSize=10${byCustomer(customerId)}`);
export const getCustomerComplaints = (customerId: string, page = 1) =>
  getJson<Paginated<ComplaintRow>>(`/complaints?page=${page}&pageSize=10${byCustomer(customerId)}`);
export const getCustomerInvoices = (customerId: string, page = 1) =>
  getJson<Paginated<InvoiceRow>>(`/invoices?page=${page}&pageSize=10${byCustomer(customerId)}`);

export interface StaffOverview {
  window: { days: number; from: string; to: string };
  profile: {
    id: string;
    fullName: string;
    email: string;
    role: string;
    isActive: boolean;
    branch: { id: string; nameAr: string; nameEn: string } | null;
    teams: { id: string; name: string }[];
    employeeNo: string | null;
    jobTitle: string | null;
    department: { nameAr: string; nameEn: string } | null;
    hireDate: string | null;
    hourlyRate: string | null;
  };
  credentials: {
    id: string;
    name: string;
    kind: string;
    expiresOn: string | null;
    expired: boolean;
    expiringSoon: boolean;
  }[];
  visits: {
    assigned: number;
    completed: number;
    missed: number;
    inProgress: number;
    completionRate: number | null;
    onTimeRate: number | null;
    avgJobMinutes: number | null;
  };
  workOrders: { byStatus: Record<string, number>; awaitingReview: number; firstTimeApprovalRate: number | null };
  rework: { count: number; rate: number | null };
  reviewsDone: number;
  complaints: { open: number; resolved: number };
  incidents: { reported: number; involved: number };
  materials: { code: string; nameAr: string; nameEn: string; unit: string; quantity: string }[];
  attendance: {
    byStatus: Record<string, number>;
    unrecorded: number;
    avgCheckIn: string | null;
    days: { date: string; status: string | null }[];
  };
  leave: {
    ytdLeaveDays: number;
    ytdSickDays: number;
    /**
     * Leave requests and balances are HR data: null when the reader is not
     * HR (hr.view), the employee, or their line manager / department head.
     */
    pending: number | null;
    recent:
      | {
          reference: string;
          status: string;
          startDate: string;
          endDate: string;
          days: string;
          leaveType: { nameAr: string; nameEn: string };
        }[]
      | null;
    balances: { code: string; nameAr: string; nameEn: string; available: string; used: string }[] | null;
  };
  dailySeries: { date: string; assigned: number; completed: number }[];
  upcoming: {
    id: string;
    reference: string;
    scheduledAt: string;
    status: string;
    kind: string;
    site: { name: string; city: string; customer: { name: string } };
  }[];
  /** Inspection & QA audits of this person's work, completed in the window. */
  qualityAudits?: {
    count: number;
    averageScore: number | null;
    passed: number;
    conditional: number;
    failed: number;
    criticalFailures: number;
  };
  /** Leads assigned to this person: open now, won or lost in the window. */
  leads?: { open: number; won: number; lost: number; winRate: number | null };
}

/** "me" for the signed-in employee's own dashboard. */
export const getStaffOverview = (userId: string, days = 30) =>
  getJson<StaffOverview>(`/staff/${userId === 'me' ? 'me' : encodeURIComponent(userId)}/overview?days=${days}`);

// --- customer portal (بوابة العملاء) -------------------------------------------

type Bilingual = { nameAr: string; nameEn: string };

export interface PortalSummary {
  customer: { code: string; name: string } | null;
  activeSites: number;
  activeContracts: number;
  nextVisit: { reference: string; scheduledAt: string; site: { name: string }; serviceType: Bilingual | null } | null;
  upcomingVisits30d: number;
  completedVisits90d: number;
  openComplaints: number;
  outstandingAmount: string;
  overdueAmount: string;
  recentServiceReports: { workOrderId: string; reference: string; completedAt: string | null; site: string }[];
  actionItems: number;
}

export interface PortalSite {
  id: string;
  name: string;
  address: string;
  city: string;
  activeContracts: number;
  lastVisitAt: string | null;
  nextVisitAt: string | null;
}

export interface PortalContract {
  id: string;
  reference: string;
  status: string;
  frequency: string;
  visitsPerPeriod: number;
  startDate: string;
  endDate: string;
  value: string;
  site: { name: string };
  services: Bilingual[];
  visits: { scheduled: number; completed: number; missed: number };
}

export interface PortalVisit {
  id: string;
  reference: string;
  status: string;
  kind: string;
  scheduledAt: string;
  site: { id: string; name: string };
  serviceType: Bilingual | null;
  technician: { fullName: string } | null;
  serviceReport: { workOrderId: string; completedAt: string | null } | null;
}

export interface PortalServiceReport {
  id: string;
  reference: string;
  startedAt: string | null;
  completedAt: string | null;
  treatmentNotes: string | null;
  postServiceAdvice: string | null;
  photos: string[];
  visit: {
    reference: string;
    scheduledAt: string;
    kind: string;
    site: { name: string; address: string; city: string };
    serviceType: Bilingual | null;
    technician: { fullName: string } | null;
  };
  observations: { severity: string; locationNote: string | null; pestType: Bilingual }[];
  materials: {
    quantity: string;
    dosageNote: string | null;
    batch: {
      batchNo: string;
      expiryDate: string | null;
      product: Bilingual & { unit: string; activeIngredient: string | null; registrationNo: string | null };
    };
  }[];
}

export interface PortalInvoiceRow {
  id: string;
  reference: string;
  status: string;
  issueDate: string;
  dueDate: string;
  total: string;
  amountPaid: string;
  balance: string;
  overdue: boolean;
}

export interface PortalInvoice {
  id: string;
  reference: string;
  status: string;
  issueDate: string;
  dueDate: string;
  subtotal: string;
  taxRate: string;
  taxTotal: string;
  total: string;
  amountPaid: string;
  contract: { reference: string } | null;
  lines: { description: string; quantity: string; unitPrice: string; lineTotal: string }[];
  payments: { paidAt: string; method: string; amount: string; reference: string | null }[];
}

export interface PortalComplaint {
  id: string;
  reference: string;
  subject: string;
  status: string;
  severity: string;
  channel: string;
  createdAt: string;
  resolvedAt: string | null;
  correctiveAction: string | null;
  site: { name: string } | null;
}

export interface PortalActionItem {
  id: string;
  kind: string;
  description: string;
  frequency: string | null;
  pestType: Bilingual | null;
  planReference: string;
  agreedAt: string | null;
  site: string;
}

export const getPortalSummary = () => getJson<PortalSummary>('/portal/summary');
export const getPortalSites = () => getJson<PortalSite[]>('/portal/sites');
export const getPortalContracts = () => getJson<PortalContract[]>('/portal/contracts');
export const getPortalVisits = (page: number, when: 'upcoming' | 'past', siteId?: string) =>
  getJson<Paginated<PortalVisit>>(
    `/portal/visits?page=${page}&pageSize=20&when=${when}${siteId ? `&siteId=${encodeURIComponent(siteId)}` : ''}`,
  );
export const getPortalServiceReport = (workOrderId: string) =>
  getJson<PortalServiceReport>(`/portal/service-reports/${encodeURIComponent(workOrderId)}`);
export const getPortalInvoices = (page: number) =>
  getJson<Paginated<PortalInvoiceRow>>(`/portal/invoices?page=${page}&pageSize=20`);
export const getPortalInvoice = (id: string) => getJson<PortalInvoice>(`/portal/invoices/${encodeURIComponent(id)}`);
export const getPortalComplaints = (page: number) =>
  getJson<Paginated<PortalComplaint>>(`/portal/complaints?page=${page}&pageSize=20`);
export const createPortalComplaint = (input: { subject: string; description: string; siteId?: string; severity?: string }) =>
  postJson<{ id: string; reference: string }>('/portal/complaints', input);
export const getPortalActionItems = () => getJson<PortalActionItem[]>('/portal/action-items');
export const downloadPortalServiceReportPdf = (workOrderId: string, locale: string) =>
  downloadPdf(`/portal/service-reports/${encodeURIComponent(workOrderId)}/pdf?locale=${locale === 'ar' ? 'ar' : 'en'}`);
export const downloadPortalInvoicePdf = (id: string, locale: string) =>
  downloadPdf(`/portal/invoices/${encodeURIComponent(id)}/pdf?locale=${locale === 'ar' ? 'ar' : 'en'}`);

// Staff side: who at a customer can sign in to the portal.
export interface PortalUserRow {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  customerContactId: string | null;
}
export const getCustomerPortalUsers = (customerId: string) =>
  getJson<PortalUserRow[]>(`/customers/${encodeURIComponent(customerId)}/portal-users`);
export const inviteCustomerPortalUser = (
  customerId: string,
  input: { contactId?: string; email?: string; fullName?: string; password: string },
) => postJson<PortalUserRow>(`/customers/${encodeURIComponent(customerId)}/portal-users`, input);
export const setCustomerPortalUserActive = (customerId: string, userId: string, isActive: boolean) =>
  patchJson<PortalUserRow>(`/customers/${encodeURIComponent(customerId)}/portal-users/${encodeURIComponent(userId)}`, {
    isActive,
  });
