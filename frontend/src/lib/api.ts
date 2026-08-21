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
  dueDate: string;
  taxRate?: number;
  lines: { description: string; quantity?: number; unitPrice: number }[];
}) => postJson<InvoiceRow>('/invoices', input);

export const issueInvoice = (id: string) =>
  patchJson<InvoiceRow>(`/invoices/${id}/issue`, {});

export const recordPayment = (
  id: string,
  input: { amount: number; method: string; reference?: string; paidAt?: string },
) => postJson<InvoiceRow>(`/invoices/${id}/payments`, input);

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
  location: string | null;
}
export const getWarehouses = () => getJson<WarehouseRow[]>('/inventory/warehouses');

// --- contracts (§7) ----------------------------------------------------------

export const renewContract = (
  id: string,
  input: { startDate: string; endDate: string; value?: number },
) => postJson<ContractRow>(`/contracts/${id}/renew`, input);

// --- visits (§8) -------------------------------------------------------------

export const createVisit = (input: {
  siteId: string;
  scheduledAt: string;
  kind: string;
  contractId?: string;
  serviceTypeId?: string;
  technicianId?: string;
  teamId?: string;
  notes?: string;
}) => postJson<VisitRow>('/visits', input);

// --- work-order review (§15) -------------------------------------------------

export const reviewWorkOrder = (
  id: string,
  input: { approved: boolean; reviewNotes?: string },
) => postJson<WorkOrderRow>(`/work-orders/${id}/review`, input);

export interface WorkOrderDetailFull extends WorkOrderRow {
  treatmentNotes: string | null;
  postServiceAdvice: string | null;
  customerSignature: string | null;
  photoUrls: string[];
  reviewNotes: string | null;
  materials: {
    id: string;
    quantity: string;
    dosageNote: string | null;
    batch: { batchNo: string; product: { nameEn: string; nameAr: string; unit: string } };
  }[];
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
  contributingFactors: string | null;
  recommendations: string | null;
  notes: string | null;
  site: InspectionRow['site'] & {
    areas: { id: string; name: string; kind: string }[];
  };
  findings: {
    id: string;
    severity: string;
    evidence: string | null;
    locationNote: string | null;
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
    notes?: string;
    findings: {
      pestTypeId: string;
      severity: string;
      areaId?: string;
      evidence?: string;
      locationNote?: string;
    }[];
  },
) => postJson<InspectionDetail>(`/inspections/${id}/complete`, input);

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
export const getProjects = (page = 1, q = '') =>
  getJson<Paginated<ProjectRow>>(
    `/projects?page=${page}&pageSize=25${q ? `&q=${encodeURIComponent(q)}` : ''}`,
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
}
export const getAssets = (page = 1, q = '') =>
  getJson<Paginated<AssetRow>>(
    `/assets?page=${page}&pageSize=25${q ? `&q=${encodeURIComponent(q)}` : ''}`,
  );
export const createAsset = (input: {
  code: string;
  name: string;
  kind: string;
  serialNumber?: string;
  plateNumber?: string;
  nextServiceAt?: string;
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
  members: {
    id: string;
    user: { id: string; fullName: string; email: string; role: { name: string } };
  }[];
  _count: { visits: number };
}
export const getTeams = () => getJson<TeamRow[]>('/teams');
export const createTeam = (name: string) => postJson<TeamRow>('/teams', { name });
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

// --- accounts -----------------------------------------------------------------

export interface UserRow {
  id: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
}
export const getUsers = () => getJson<UserRow[]>('/auth/users');

export const createUser = (input: {
  email: string;
  fullName: string;
  role: string;
  password: string;
}) => postJson<UserRow>('/auth/users', input);

export const updateUser = (
  id: string,
  input: { role?: string; isActive?: boolean; fullName?: string },
) => patchJson<UserRow>(`/auth/users/${id}`, input);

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
  asset: { id: string; code: string; name: string } | null;
  project: { id: string; reference: string; name: string } | null;
  recordedBy: { id: string; fullName: string };
}
export const getExpenses = (page = 1) =>
  getJson<Paginated<ExpenseRow>>(`/expenses?page=${page}&pageSize=25`);

export const createExpense = (input: {
  category: string;
  amount: number;
  incurredOn: string;
  description: string;
  assetId?: string;
  projectId?: string;
  reference?: string;
}) => postJson<ExpenseRow>('/expenses', input);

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
  items: { nameEn: string; unit: string; quantity: string }[];
}
export const getCustody = () => getJson<CustodyRow[]>('/inventory/custody');

// --- quality and safety (§15) -----------------------------------------------

export interface ChecklistTemplateRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  items: {
    id: string;
    order: number;
    promptEn: string;
    promptAr: string;
    isCritical: boolean;
  }[];
}
export const getChecklistTemplates = () =>
  getJson<ChecklistTemplateRow[]>('/quality/checklist-templates');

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
export const getIncidents = (page = 1) =>
  getJson<Paginated<IncidentRow>>(`/quality/incidents?page=${page}&pageSize=25`);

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
