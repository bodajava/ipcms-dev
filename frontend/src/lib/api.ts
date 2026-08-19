const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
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
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  if (res.status === 401 && retryOn401 && path !== "/auth/refresh") {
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

// Concurrent callers must share one refresh. The server rotates the refresh
// token and treats a second use of an already-rotated token as theft,
// revoking every session — so two parallel refreshes (React StrictMode's
// double-invoked effects, or several requests 401-ing at once) would log the
// user out. This promise collapses them into a single round trip.
let inFlightRefresh: Promise<SessionResponse | null> | null = null;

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
      return session;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function logout(): Promise<void> {
  await apiFetch("/auth/logout", { method: "POST" }, false);
  setAccessToken(null);
}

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

export interface CustomerRow {
  id: string;
  code: string;
  name: string;
  type: string;
  isActive: boolean;
  contacts: { name: string; phone: string }[];
  _count: { sites: number; contracts: number };
}

export const getCustomers = (page = 1, q = '') =>
  getJson<Paginated<CustomerRow>>(
    `/customers?page=${page}&pageSize=25${q ? `&q=${encodeURIComponent(q)}` : ''}`,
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
  _count: { visits: number };
}

export const getContracts = (page = 1) =>
  getJson<Paginated<ContractRow>>(`/contracts?page=${page}&pageSize=25`);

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

export const getInspections = (page = 1) =>
  getJson<Paginated<InspectionRow>>(`/inspections?page=${page}&pageSize=25`);

export interface VisitRow {
  id: string;
  reference: string;
  status: string;
  kind: string;
  scheduledAt: string;
  site: { id: string; name: string; city: string; customer: { id: string; name: string } };
  serviceType: { nameEn: string; nameAr: string } | null;
  technician: { id: string; fullName: string } | null;
  workOrder: { id: string; reference: string; status: string } | null;
}

export const getVisits = (page = 1) =>
  getJson<Paginated<VisitRow>>(`/visits?page=${page}&pageSize=25`);

export interface InventoryAlerts {
  lowStock: {
    id: string;
    code: string;
    nameEn: string;
    nameAr: string;
    unit: string;
    onHand: string;
    reorderLevel: string;
  }[];
  expiring: {
    id: string;
    batchNo: string;
    quantity: string;
    expiryDate: string;
    product: { nameEn: string; nameAr: string; unit: string };
    warehouse: { name: string };
  }[];
}

export const getInventoryAlerts = () => getJson<InventoryAlerts>('/inventory/alerts');

export interface SiteRow {
  id: string;
  name: string;
  address: string;
  city: string;
  areaSqm: string | null;
  customer: { id: string; name: string; code: string };
  _count: { areas: number; visits: number };
}

export const getSites = (page = 1, q = '') =>
  getJson<Paginated<SiteRow>>(
    `/sites?page=${page}&pageSize=25${q ? `&q=${encodeURIComponent(q)}` : ''}`,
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
  onHand: string;
  reorderLevel: string;
  batchCount: number;
}

export const getProducts = (page = 1, q = '') =>
  getJson<Paginated<ProductRow>>(
    `/inventory/products?page=${page}&pageSize=25${q ? `&q=${encodeURIComponent(q)}` : ''}`,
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
}

export const getComplaints = (page = 1) =>
  getJson<Paginated<ComplaintRow>>(`/complaints?page=${page}&pageSize=25`);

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
}

export const getInvoices = (page = 1) =>
  getJson<Paginated<InvoiceRow>>(`/invoices?page=${page}&pageSize=25`);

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

export const getWorkOrders = (page = 1) =>
  getJson<Paginated<WorkOrderRow>>(`/work-orders?page=${page}&pageSize=25`);

// --- domain writes ----------------------------------------------------------

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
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
  name: string;
  address: string;
  city: string;
  areaSqm?: number;
  accessNotes?: string;
}

export const createSite = (input: CreateSiteInput) => postJson<SiteRow>('/sites', input);

export interface CreateInspectionInput {
  customerId: string;
  siteId: string;
  scheduledAt: string;
  inspectorId?: string;
  notes?: string;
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
    customer: { id: string; name: string };
    areas: { id: string; name: string; kind: string }[];
  };
  serviceType: { id: string; nameEn: string; nameAr: string } | null;
  contract: { id: string; reference: string; scope: string | null } | null;
  workOrder: { id: string; reference: string; status: string } | null;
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
  treatmentNotes?: string;
  postServiceAdvice?: string;
  customerSignature?: string;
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
  const body = new FormData();
  body.append('file', file);

  const headers = new Headers();
  const token = getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`${API_URL}/uploads/work-order-photo`, {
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

export interface CreateQuoteInput {
  customerId: string;
  inspectionId?: string;
  validUntil?: string;
  taxRate?: number;
  terms?: string;
  notes?: string;
  lines: {
    serviceTypeId: string;
    description?: string;
    quantity?: number;
    unitPrice: number;
    areaSqm?: number;
  }[];
}

export interface QuoteRow {
  id: string;
  reference: string;
  status: string;
  subtotal: string;
  taxRate: string;
  taxTotal: string;
  total: string;
  validUntil: string | null;
  createdAt: string;
  customer: { id: string; name: string };
  _count?: { lines: number };
}

export const createQuote = (input: CreateQuoteInput) => postJson<QuoteRow>('/quotes', input);

export const getQuotes = (page = 1) =>
  getJson<Paginated<QuoteRow>>(`/quotes?page=${page}&pageSize=25`);

export interface AcceptQuoteInput {
  siteId: string;
  frequency: string;
  startDate: string;
  endDate: string;
  visitsPerPeriod?: number;
  scope?: string;
}

export const acceptQuote = (quoteId: string, input: AcceptQuoteInput) =>
  postJson<ContractRow>(`/quotes/${quoteId}/accept`, input);

export const generateSchedule = (contractId: string) =>
  postJson<{ created: number }>(`/contracts/${contractId}/generate-schedule`, {});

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
