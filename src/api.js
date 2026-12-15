import { apiUrl } from "./config/site.js";

const TOKEN_KEY = "tct-admin-token";
const USER_KEY = "tct-admin-user";

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSession(token, user) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    /* ignore */
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
}

export function getSavedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// Never let a stalled API leave a page spinning forever.
const REQUEST_TIMEOUT_MS = 15000;

const FINANCE_TOKEN_KEY = "tct-finance-token";

export function getFinanceToken() {
  try {
    return sessionStorage.getItem(FINANCE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setFinanceToken(token) {
  try {
    if (token) sessionStorage.setItem(FINANCE_TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

export function clearFinanceToken() {
  try {
    sessionStorage.removeItem(FINANCE_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

async function request(path, options = {}) {
  const token = getToken();
  const financeToken = getFinanceToken();
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  if (options.signal?.aborted) ctrl.abort();
  else options.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(financeToken ? { "X-Finance-Token": financeToken } : {}),
    ...(options.headers || {}),
  };
  try {
    const res = await fetch(apiUrl(path), {
      ...options,
      headers,
      signal: ctrl.signal,
    });
    // Keep timeout/cancellation active while the response body downloads too.
    const body = await res.json().catch((err) => {
      if (ctrl.signal.aborted) throw err;
      return null;
    });
    if (res.status === 401 && token === getToken()) clearSession();
    if (!res.ok) {
      const err = new Error(body?.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return body;
  } catch (err) {
    if (options.signal?.aborted) {
      throw new DOMException("Request cancelled", "AbortError");
    }
    if (err.status) throw err;
    if (err && err.name === "AbortError") {
      throw new Error("The server took too long to respond. Please try again.");
    }
    throw new Error("Could not reach the server. Please check your connection.");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}

function adminList(path, params, options) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  }
  return request(`${path}${query.size ? `?${query}` : ""}`, options);
}

export const postLead = (form) =>
  request("/api/leads", {
    method: "POST",
    body: JSON.stringify(form),
  });

export const postTourEnquiry = (form) =>
  request("/api/tour-enquiries", {
    method: "POST",
    body: JSON.stringify(form),
  });

export const postLogin = (creds) =>
  request("/api/login", {
    method: "POST",
    body: JSON.stringify(creds),
  });

export const getApplications = (params, options) => adminList("/api/admin/applications", params, options);

export const getLeads = (params, options) => adminList("/api/admin/leads", params, options);

export const getTourEnquiries = (params, options) => adminList("/api/admin/tour-enquiries", params, options);

export const deleteTourEnquiry = (id) =>
  request("/api/admin/tour-enquiries", {
    method: "DELETE",
    body: JSON.stringify({ id }),
  });

export const getInternships = (params, options) => adminList("/api/admin/internships", params, options);

export const getAuthLog = (params, options) => adminList("/api/admin/authlog", params, options);

export const getSessions = (options) => request("/api/admin/sessions", options);

export const getHealth = (options) => request("/api/health", options);

export const postRevokeSession = (tokenPreview) =>
  request("/api/admin/sessions/revoke", {
    method: "POST",
    body: JSON.stringify({ tokenPreview }),
  });

export const postLogout = () =>
  request("/api/logout", { method: "POST", body: "{}" });

export const getGallery = () => request("/api/gallery");
export const getAdminGallery = (params, options) => adminList("/api/admin/gallery", params, options);

export const postGalleryPhoto = (data) => {
  if (typeof FormData !== "undefined" && data instanceof FormData) {
    return request("/api/admin/gallery", {
      method: "POST",
      body: data,
    });
  }
  return request("/api/admin/gallery", {
    method: "POST",
    body: JSON.stringify(data),
  });
};

export const convertHeicFile = (file) => {
  const formData = new FormData();
  formData.append("image", file);
  return request("/api/admin/convert-heic", {
    method: "POST",
    body: formData,
  });
};

export const deleteGalleryPhoto = (id) =>
  request(`/api/admin/gallery/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: JSON.stringify({ id }),
  });

export const getOffers = (params, options) => adminList("/api/admin/offers", params, options);

export const postSendOffer = (data) =>
  request("/api/admin/offers/send", {
    method: "POST",
    body: JSON.stringify(data),
  });

export const deleteOffer = (id) =>
  request(`/api/admin/offers/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: JSON.stringify({ id }),
  });

export const getOfferByAcceptToken = (token) =>
  request(`/api/offers/accept/${encodeURIComponent(token)}`);

export const postAcceptOffer = (token, data) =>
  request(`/api/offers/accept/${encodeURIComponent(token)}`, {
    method: "POST",
    body: JSON.stringify(data),
  });

export const postRejectOffer = (token, data) =>
  request(`/api/offers/reject/${encodeURIComponent(token)}`, {
    method: "POST",
    body: JSON.stringify(data),
  });

// ---------- Advertisement & Popup APIs ----------
export const getAds = (params = {}) => {
  const q = new URLSearchParams();
  if (params.page) q.set("page", params.page);
  if (params.placement) q.set("placement", params.placement);
  const qs = q.toString();
  return request(`/api/ads${qs ? `?${qs}` : ""}`);
};

export const trackAd = (id, type = "view") =>
  request(`/api/ads/${id}/track`, {
    method: "POST",
    body: JSON.stringify({ type }),
  }).catch(() => {});

export const getAdminAds = (options) => request("/api/admin/ads", options);

export const postAdminAd = (data) => {
  if (typeof FormData !== "undefined" && data instanceof FormData) {
    return request("/api/admin/ads", {
      method: "POST",
      body: data,
    });
  }
  return request("/api/admin/ads", {
    method: "POST",
    body: JSON.stringify(data),
  });
};

export const putAdminAd = (id, data) => {
  if (typeof FormData !== "undefined" && data instanceof FormData) {
    return request(`/api/admin/ads/${id}`, {
      method: "PUT",
      body: data,
    });
  }
  return request(`/api/admin/ads/${id}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
};

export const toggleAdminAd = (id) =>
  request(`/api/admin/ads/${id}/toggle`, {
    method: "PATCH",
    body: "{}",
  });

export const deleteAdminAd = (id) =>
  request(`/api/admin/ads/${id}`, {
    method: "DELETE",
  });

// ---------- Finance & Company Expense APIs ----------
export const getFinanceLockStatus = (options) => request("/api/admin/finance/lock-status", options);

export const postUnlockFinance = (passcode) =>
  request("/api/admin/finance/unlock", {
    method: "POST",
    body: JSON.stringify({ passcode }),
  });

export const postLockFinance = () =>
  request("/api/admin/finance/lock", {
    method: "POST",
    body: "{}",
  });

export const postChangeFinanceLock = (payload) =>
  request("/api/admin/finance/change-lock", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const getExpenses = (options) => request("/api/admin/expenses", options);

export const postExpense = (data) =>
  request("/api/admin/expenses", {
    method: "POST",
    body: JSON.stringify(data),
  });

export const putExpense = (id, data) =>
  request(`/api/admin/expenses/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });

export const postImportExpenses = (rows) =>
  request("/api/admin/expenses/import", {
    method: "POST",
    body: JSON.stringify({ rows }),
  });

export const deleteExpense = (id) =>
  request(`/api/admin/expenses/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: JSON.stringify({ id }),
  });

// ---------- Staff & Intern Attendance APIs ----------
export const getAttendanceData = (options) => request("/api/admin/attendance", options);

export const postAttendanceMember = (data) =>
  request("/api/admin/attendance/members", {
    method: "POST",
    body: JSON.stringify(data),
  });

export const postAttendanceMembersBulk = (members) =>
  request("/api/admin/attendance/members/bulk", {
    method: "POST",
    body: JSON.stringify({ members }),
  });

export const putAttendanceMember = (id, data) =>
  request(`/api/admin/attendance/members/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });

export const deleteAttendanceMember = (id) =>
  request(`/api/admin/attendance/members/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: JSON.stringify({ id }),
  });

export const postMarkAttendance = (data) =>
  request("/api/admin/attendance/mark", {
    method: "POST",
    body: JSON.stringify(data),
  });

export const postAdminAttendancePermission = (data) =>
  request("/api/admin/attendance/permission", {
    method: "POST",
    body: JSON.stringify(data),
  });

export const postAdminSendAbsenteesMail = (date) =>
  request("/api/admin/attendance/send-absentees-mail", {
    method: "POST",
    body: JSON.stringify({ date }),
  });

// ---------- Employee / Intern Attendance Portal ----------
const MEMBER_TOKEN_KEY = "tct-member-token";
const MEMBER_USER_KEY = "tct-member-user";

export function getMemberToken() {
  try {
    return localStorage.getItem(MEMBER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setMemberSession(token, member) {
  try {
    localStorage.setItem(MEMBER_TOKEN_KEY, token);
    if (member) localStorage.setItem(MEMBER_USER_KEY, JSON.stringify(member));
  } catch {
    /* ignore */
  }
}

export function clearMemberSession() {
  try {
    localStorage.removeItem(MEMBER_TOKEN_KEY);
    localStorage.removeItem(MEMBER_USER_KEY);
  } catch {
    /* ignore */
  }
}

export function getSavedMember() {
  try {
    const raw = localStorage.getItem(MEMBER_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function memberRequest(path, options = {}) {
  const token = getMemberToken();
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) {
    headers["Content-Type"] = headers["Content-Type"] || "application/json";
  }
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res;
  try {
    res = await fetch(apiUrl(path), {
      ...options,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("Server took too long to respond. Please try again.");
    }
    throw new Error("Cannot reach the server. Please check your connection.");
  } finally {
    clearTimeout(timer);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const postMemberLogin = (credentials) =>
  memberRequest("/api/attendance/login", {
    method: "POST",
    body: JSON.stringify(credentials),
  });

export const getMemberMe = () => memberRequest("/api/attendance/me");

export const postMemberMarkAttendance = (payload) =>
  memberRequest("/api/attendance/me/mark", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const postMemberAskPermission = (payload) =>
  memberRequest("/api/attendance/me/permission", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const postMemberLogout = () =>
  memberRequest("/api/attendance/logout", {
    method: "POST",
    body: "{}",
  });

export const postMemberChangePassword = (payload) =>
  memberRequest("/api/attendance/me/change-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const postMemberWorkReport = (payload) =>
  memberRequest("/api/attendance/me/work-report", {
    method: "POST",
    body: JSON.stringify(payload),
  });

