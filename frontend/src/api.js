import { session } from "./auth/session.js";

import { API_URL } from "./lib/apiUrl.js";

// One id per open tab, so a change this tab makes can be told apart from the
// same change echoed back over the socket (see appearance:changed).
export const CLIENT_ID = (() => {
  try { return crypto.randomUUID(); } catch { return `c-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
})();

const OFFLINE = "Can't reach the server right now. Check your connection and try again.";
const SIGNED_OUT = "You've been signed out. Please sign in again.";

// fetch with the access token: refreshed first if it's about to lapse, and
// one retry when the server says it expired in flight. A 401 for any other
// reason means the session is over everywhere.
async function authFetch(url, init = {}, { retry = true } = {}) {
  const token = await session.getValidToken().catch(() => { throw new Error(OFFLINE); });
  if (!token) throw new Error(SIGNED_OUT);
  let res;
  try {
    res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  } catch {
    throw new Error(OFFLINE);
  }
  if (res.status === 401) {
    let code = null;
    try { code = (await res.clone().json()).code; } catch { /* not JSON */ }
    if (code === "token_expired" && retry) {
      await session.refresh({ force: true }).catch(() => null);
      return authFetch(url, init, { retry: false });
    }
    session.ended(code === "session_ended" ? "revoked" : "revoked");
    throw new Error(SIGNED_OUT);
  }
  return res;
}

async function request(path, { method = "GET", body, auth = true, headers: extraHeaders, credentials } = {}) {
  const init = {
    method,
    headers: { "Content-Type": "application/json", ...(extraHeaders || {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    ...(credentials ? { credentials } : {}),
  };
  let res;
  if (auth) {
    res = await authFetch(`${API_URL}/api${path}`, init);
  } else {
    try { res = await fetch(`${API_URL}/api${path}`, init); } catch { throw new Error(OFFLINE); }
  }

  if (res.status === 204) return null;

  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }

  if (!res.ok) {
    const message = data?.error || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data;
}

// Shared by both Word reports: bytes, not JSON, and the server picks the
// filename (read back out of Content-Disposition).
async function downloadReport(workspaceId, file, { userId, projectId, from, to } = {}) {
  const params = new URLSearchParams();
  if (userId) params.set("userId", userId);
  if (projectId) params.set("projectId", projectId);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const query = params.toString();
  const res = await authFetch(`${API_URL}/api/workspaces/${workspaceId}/reports/${file}${query ? `?${query}` : ""}`);
  if (!res.ok) {
    let message = null;
    try { message = (await res.json()).error; } catch { /* not JSON */ }
    if (message) throw new Error(message);
    if (res.status === 404) {
      throw new Error("The server has no report endpoint yet — the backend is still running the previous build. Run npm install in backend/ and restart it.");
    }
    throw new Error(`Report failed (${res.status})`);
  }
  const disposition = res.headers.get("Content-Disposition") || "";
  const match = /filename="([^"]+)"/.exec(disposition);
  return { blob: await res.blob(), fileName: match ? match[1] : "PM-Yangkhor-Report.docx" };
}

export const api = {
  API_URL,
  getToken: () => session.getToken(),

  register: (payload) => request("/auth/register", { method: "POST", body: payload, auth: false, credentials: "include" }),
  updateAppearance: (appearance) =>
    request("/users/me/appearance", { method: "PATCH", body: appearance, headers: { "X-Client-Id": CLIENT_ID } }),
  login: (payload) => request("/auth/login", { method: "POST", body: payload, auth: false, credentials: "include" }),
  getHealth: () => request("/health", { auth: false }),
  me: () => request("/auth/me"),
  forgotPassword: (email) => request("/auth/forgot-password", { method: "POST", body: { email }, auth: false }),
  resetPassword: (token, password) => request("/auth/reset-password", { method: "POST", body: { token, password }, auth: false, credentials: "include" }),

  getWorkspaces: () => request("/workspaces"),
  createWorkspace: (name) => request("/workspaces", { method: "POST", body: { name } }),
  renameWorkspace: (workspaceId, name) => request(`/workspaces/${workspaceId}`, { method: "PATCH", body: { name } }),
  getMembers: (workspaceId) => request(`/workspaces/${workspaceId}/members`),
  inviteToWorkspace: (workspaceId, email) => request(`/workspaces/${workspaceId}/invite`, { method: "POST", body: { email } }),
  setMemberRole: (workspaceId, userId, role) => request(`/workspaces/${workspaceId}/members/${userId}/role`, { method: "PATCH", body: { role } }),
  // Your own password. The server signs out every other session and returns
  // a fresh token for this one.
  changePassword: async (currentPassword, newPassword) => {
    const res = await request("/users/me/password", { method: "POST", body: { currentPassword, newPassword } });
    if (res?.token) session.replaceToken(res);
    return res;
  },
  // Tenders (BRD v2.2 §7)
  listTenders: (workspaceId) => request(`/workspaces/${workspaceId}/tenders`),
  myTenderItems: (workspaceId) => request(`/workspaces/${workspaceId}/tenders/my-items`),
  getTender: (workspaceId, id) => request(`/workspaces/${workspaceId}/tenders/${id}`),
  createTender: (workspaceId, body) => request(`/workspaces/${workspaceId}/tenders`, { method: "POST", body }),
  updateTender: (workspaceId, id, body) => request(`/workspaces/${workspaceId}/tenders/${id}`, { method: "PATCH", body }),
  deleteTender: (workspaceId, id) => request(`/workspaces/${workspaceId}/tenders/${id}`, { method: "DELETE" }),
  addTenderItem: (workspaceId, id, body) => request(`/workspaces/${workspaceId}/tenders/${id}/items`, { method: "POST", body }),
  updateTenderItem: (workspaceId, id, itemId, body) => request(`/workspaces/${workspaceId}/tenders/${id}/items/${itemId}`, { method: "PATCH", body }),
  deleteTenderItem: (workspaceId, id, itemId) => request(`/workspaces/${workspaceId}/tenders/${id}/items/${itemId}`, { method: "DELETE" }),
  handoverTender: (workspaceId, id, body) => request(`/workspaces/${workspaceId}/tenders/${id}/handover`, { method: "POST", body }),
  convertTender: (workspaceId, id, body) => request(`/workspaces/${workspaceId}/tenders/${id}/convert`, { method: "POST", body }),
  setTenderFinanceAccess: (workspaceId, userId, allowed) => request(`/workspaces/${workspaceId}/tenders/finance-access/${userId}`, { method: "PUT", body: { allowed } }),
  deleteTenderDocument: (workspaceId, id, docId) => request(`/workspaces/${workspaceId}/tenders/${id}/documents/${docId}`, { method: "DELETE" }),
  addTenderDocument: async (workspaceId, id, { file, ...fields }) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== "") form.append(k, String(v));
    if (file) form.append("file", file);
    const res = await authFetch(`${API_URL}/api/workspaces/${workspaceId}/tenders/${id}/documents`, { method: "POST", body: form });
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) throw new Error(data?.error || `Upload failed (${res.status})`);
    return data;
  },
  // Lifecycle register (BRD v2.2 §8)
  getLifecycle: (workspaceId) => request(`/workspaces/${workspaceId}/lifecycle`),
  getProjectLifecycle: (workspaceId, projectId) => request(`/workspaces/${workspaceId}/lifecycle/projects/${projectId}`),
  lifecycleCreate: (workspaceId, kind, parentId, body) => request(`/workspaces/${workspaceId}/lifecycle/${kind === "finding" ? `uat/${parentId}/findings` : `projects/${parentId}/${{ uat: "uat", warranty: "warranties", amc: "amc" }[kind]}`}`, { method: "POST", body }),
  lifecycleUpdate: (workspaceId, kind, id, body) => request(`/workspaces/${workspaceId}/lifecycle/${{ uat: "uat", finding: "findings", warranty: "warranties", amc: "amc" }[kind]}/${id}`, { method: "PATCH", body }),
  lifecycleDelete: (workspaceId, kind, id) => request(`/workspaces/${workspaceId}/lifecycle/${{ uat: "uat", finding: "findings", warranty: "warranties", amc: "amc" }[kind]}/${id}`, { method: "DELETE" }),
  renewAmc: (workspaceId, id) => request(`/workspaces/${workspaceId}/lifecycle/amc/${id}/renew`, { method: "POST" }),
  getExecutiveTenders: (workspaceId) => request(`/workspaces/${workspaceId}/executive/tenders`),
  getExecutiveLifecycle: (workspaceId) => request(`/workspaces/${workspaceId}/executive/lifecycle`),
  // A file from an authorised endpoint, saved under its own name.
  downloadAuthorised: async (path, fallbackName) => {
    const res = await authFetch(`${API_URL}/api${path}`);
    if (!res.ok) { let msg = `Download failed (${res.status})`; try { msg = (await res.json()).error || msg; } catch { /* not JSON */ } throw new Error(msg); }
    const name = (res.headers.get("content-disposition") || "").match(/filename="?([^";]+)"?/)?.[1];
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url; a.download = name ? decodeURIComponent(name) : fallbackName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  // Where you're signed in.
  listSessions: () => request("/auth/sessions"),
  revokeSession: (id) => request(`/auth/sessions/${id}`, { method: "DELETE" }),
  revokeOtherSessions: () => request("/auth/sessions/revoke-others", { method: "POST" }),

  // Super Admin (system-wide administrator).
  superAdminOverview: () => request("/superadmin/overview"),
  superAdminStats: () => request("/superadmin/stats"),
  superAdminCreateUser: (payload) => request("/superadmin/users", { method: "POST", body: payload }),
  superAdminResetPassword: (userId) => request(`/superadmin/users/${userId}/reset-password`, { method: "POST" }),
  superAdminSetSuperAdmin: (userId, superAdmin) => request(`/superadmin/users/${userId}/super-admin`, { method: "PATCH", body: { superAdmin } }),
  superAdminSetMembership: (workspaceId, userId, role) => request(`/superadmin/workspaces/${workspaceId}/members/${userId}`, { method: "PUT", body: { role } }),

  setMemberTitle: (workspaceId, userId, title) => request(`/workspaces/${workspaceId}/members/${userId}/title`, { method: "PATCH", body: { title } }),
  removeMember: (workspaceId, userId) => request(`/workspaces/${workspaceId}/members/${userId}`, { method: "DELETE" }),
  getWorkload: (workspaceId) => request(`/workspaces/${workspaceId}/workload`),

  getProjects: (workspaceId) => request(`/workspaces/${workspaceId}/projects`),
  createProject: (workspaceId, payload) => request(`/workspaces/${workspaceId}/projects`, { method: "POST", body: payload }),
  getProjectFolders: (workspaceId) => request(`/workspaces/${workspaceId}/project-folders`),
  createProjectFolder: (workspaceId, name, parentId) => request(`/workspaces/${workspaceId}/project-folders`, { method: "POST", body: { name, parentId: parentId || null } }),
  updateProjectFolder: (workspaceId, id, patch) => request(`/workspaces/${workspaceId}/project-folders/${id}`, { method: "PATCH", body: patch }),
  deleteProjectFolder: (workspaceId, id) => request(`/workspaces/${workspaceId}/project-folders/${id}`, { method: "DELETE" }),
  assignProjectFolder: (workspaceId, projectId, folderId) => request(`/workspaces/${workspaceId}/project-folders/assign`, { method: "PUT", body: { projectId, folderId: folderId || null } }),
  reorderProjects: (workspaceId, orderedIds) => request(`/workspaces/${workspaceId}/projects/reorder`, { method: "PATCH", body: { orderedIds } }),
  deleteProject: (workspaceId, projectId) => request(`/workspaces/${workspaceId}/projects/${projectId}`, { method: "DELETE" }),
  setProjectComplete: (workspaceId, projectId, complete) => request(`/workspaces/${workspaceId}/projects/${projectId}/complete`, { method: "PATCH", body: { complete } }),
  setProjectLead: (workspaceId, projectId, leadId) => request(`/workspaces/${workspaceId}/projects/${projectId}/lead`, { method: "PATCH", body: { leadId } }),
  updateProject: (workspaceId, projectId, payload) => request(`/workspaces/${workspaceId}/projects/${projectId}`, { method: "PATCH", body: payload }),
  deleteMilestoneAttachment: (workspaceId, projectId, milestoneId, attachmentId) =>
    request(`/workspaces/${workspaceId}/projects/${projectId}/milestones/${milestoneId}/attachments/${attachmentId}`, { method: "DELETE" }),
  uploadMilestoneAttachment: async (workspaceId, projectId, milestoneId, file) => {
    const form = new FormData();
    form.append("file", file);
    const res = await authFetch(`${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/milestones/${milestoneId}/attachments`, {
      method: "POST",
      body: form,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) throw new Error(data?.error || `Upload failed (${res.status})`);
    return data;
  },
  getMilestoneAttachmentBlobUrl: async (workspaceId, projectId, milestoneId, attachmentId) => {
    const res = await authFetch(`${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/milestones/${milestoneId}/attachments/${attachmentId}/file`);
    if (!res.ok) throw new Error(`Failed to load file (${res.status})`);
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  // Every milestone in the workspace, across projects — the Milestones page.
  getWorkspaceMilestones: (workspaceId) => request(`/workspaces/${workspaceId}/milestones`),
  createMilestone: (workspaceId, projectId, payload) => request(`/workspaces/${workspaceId}/projects/${projectId}/milestones`, { method: "POST", body: payload }),
  updateMilestone: (workspaceId, projectId, milestoneId, payload) => request(`/workspaces/${workspaceId}/projects/${projectId}/milestones/${milestoneId}`, { method: "PUT", body: payload }),
  deleteMilestone: (workspaceId, projectId, milestoneId) => request(`/workspaces/${workspaceId}/projects/${projectId}/milestones/${milestoneId}`, { method: "DELETE" }),
  addMilestoneLink: (workspaceId, projectId, milestoneId, label, url) => request(`/workspaces/${workspaceId}/projects/${projectId}/milestones/${milestoneId}/links`, { method: "POST", body: { label, url } }),
  deleteMilestoneLink: (workspaceId, projectId, milestoneId, linkId) => request(`/workspaces/${workspaceId}/projects/${projectId}/milestones/${milestoneId}/links/${linkId}`, { method: "DELETE" }),

  getProjectLinks: (workspaceId, projectId) => request(`/workspaces/${workspaceId}/projects/${projectId}/links`),
  addProjectLink: (workspaceId, projectId, label, url) => request(`/workspaces/${workspaceId}/projects/${projectId}/links`, { method: "POST", body: { label, url } }),
  deleteProjectLink: (workspaceId, projectId, linkId) => request(`/workspaces/${workspaceId}/projects/${projectId}/links/${linkId}`, { method: "DELETE" }),

  getHolidays: (workspaceId) => request(`/workspaces/${workspaceId}/holidays`),
  getAllTasks: (workspaceId) => request(`/workspaces/${workspaceId}/tasks`),
  ensureGeneralProject: (workspaceId) => request(`/workspaces/${workspaceId}/general-project`, { method: "POST" }),
  addHoliday: (workspaceId, date, name) => request(`/workspaces/${workspaceId}/holidays`, { method: "POST", body: { date, name } }),
  deleteHoliday: (workspaceId, holidayId) => request(`/workspaces/${workspaceId}/holidays/${holidayId}`, { method: "DELETE" }),

  getMyActivityLogs: (workspaceId, from, to) => request(`/workspaces/${workspaceId}/activity-log/mine${from ? `?from=${from}&to=${to}` : ""}`),
  getTeamActivityLogs: (workspaceId, from, to) => request(`/workspaces/${workspaceId}/activity-log/team${from ? `?from=${from}&to=${to}` : ""}`),
  saveActivityLog: (workspaceId, date, content) =>
    request(`/workspaces/${workspaceId}/activity-log/${date}`, { method: "PUT", body: { content } }),
  // Meetings (Activity Log + calendar). mine: only ones I hold or attend.
  listMeetings: (workspaceId, from, to, mine = false) =>
    request(`/workspaces/${workspaceId}/meetings?from=${from}&to=${to}${mine ? "&mine=1" : ""}`),
  createMeeting: (workspaceId, meeting) => request(`/workspaces/${workspaceId}/meetings`, { method: "POST", body: meeting }),
  updateMeeting: (workspaceId, id, meeting) => request(`/workspaces/${workspaceId}/meetings/${id}`, { method: "PUT", body: meeting }),
  deleteMeeting: (workspaceId, id) => request(`/workspaces/${workspaceId}/meetings/${id}`, { method: "DELETE" }),
  setActivityBlockStatus: (workspaceId, date, index, status) =>
    request(`/workspaces/${workspaceId}/activity-log/${date}/blocks/${index}/status`, { method: "PATCH", body: { status } }),
  updateProfile: (name) => request(`/users/me`, { method: "PATCH", body: { name } }),

  createTask: (workspaceId, projectId, payload) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks`, { method: "POST", body: payload }),
  createTasksBulk: (workspaceId, projectId, payload) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/bulk`, { method: "POST", body: payload }),
  updateTask: (workspaceId, projectId, id, patch) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${id}`, { method: "PATCH", body: patch }),
  getTaskReminders: (workspaceId, projectId, taskId) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/reminders`),
  setTaskReminders: (workspaceId, projectId, taskId, reminders, scope = "this") => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/reminders`, { method: "PUT", body: { reminders, scope } }),
  deleteTask: (workspaceId, projectId, id) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${id}`, { method: "DELETE" }),
  getProjectMembers: (workspaceId, projectId) => request(`/workspaces/${workspaceId}/projects/${projectId}/members`),
  addProjectMember: (workspaceId, projectId, userId) => request(`/workspaces/${workspaceId}/projects/${projectId}/members`, { method: "POST", body: { userId } }),
  removeProjectMember: (workspaceId, projectId, userId) => request(`/workspaces/${workspaceId}/projects/${projectId}/members/${userId}`, { method: "DELETE" }),
  setBoardOrder: (workspaceId, ids) => request(`/workspaces/${workspaceId}/tasks/order`, { method: "PUT", body: { ids } }),
  getTaskHistory: (workspaceId, projectId, taskId) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/history`),

  // Payments (Accounts edits; CEO/CTO read amounts; PM/BA get status only).
  getPayments: (workspaceId) => request(`/workspaces/${workspaceId}/payments`),
  getContracts: (workspaceId) => request(`/workspaces/${workspaceId}/payments/contracts`),
  setContract: (workspaceId, projectId, payload) => request(`/workspaces/${workspaceId}/payments/contracts/${projectId}`, { method: "PUT", body: payload }),
  createPaymentMilestone: (workspaceId, payload) => request(`/workspaces/${workspaceId}/payments/milestones`, { method: "POST", body: payload }),
  updatePaymentMilestone: (workspaceId, id, patch) => request(`/workspaces/${workspaceId}/payments/milestones/${id}`, { method: "PATCH", body: patch }),
  deletePaymentMilestone: (workspaceId, id) => request(`/workspaces/${workspaceId}/payments/milestones/${id}`, { method: "DELETE" }),
  getReceipts: (workspaceId, milestoneId) => request(`/workspaces/${workspaceId}/payments/milestones/${milestoneId}/receipts`),
  addReceipt: (workspaceId, milestoneId, payload) => request(`/workspaces/${workspaceId}/payments/milestones/${milestoneId}/receipts`, { method: "POST", body: payload }),
  deleteReceipt: (workspaceId, receiptId) => request(`/workspaces/${workspaceId}/payments/receipts/${receiptId}`, { method: "DELETE" }),

  getExecutiveSummary: (workspaceId) => request(`/workspaces/${workspaceId}/executive/summary`),

  getAttachments: (workspaceId, projectId, taskId) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/attachments`),
  deleteAttachment: (workspaceId, projectId, taskId, attachmentId) =>
    request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/attachments/${attachmentId}`, { method: "DELETE" }),

  getComments: (workspaceId, projectId, taskId) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`),
  addComment: (workspaceId, projectId, taskId, body) =>
    request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/comments`, { method: "POST", body: { body } }),

  getLinks: (workspaceId, projectId, taskId) => request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/links`),
  addLink: (workspaceId, projectId, taskId, label, url) =>
    request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/links`, { method: "POST", body: { label, url } }),
  deleteLink: (workspaceId, projectId, taskId, linkId) =>
    request(`/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/links/${linkId}`, { method: "DELETE" }),

  getDocuments: (workspaceId, projectId) => request(`/workspaces/${workspaceId}/projects/${projectId}/documents`),
  deleteDocument: (workspaceId, projectId, documentId) =>
    request(`/workspaces/${workspaceId}/projects/${projectId}/documents/${documentId}`, { method: "DELETE" }),
  uploadDocument: async (workspaceId, projectId, file) => {
    const form = new FormData();
    form.append("file", file);
    const res = await authFetch(`${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/documents`, {
      method: "POST",
      body: form,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) throw new Error(data?.error || `Upload failed (${res.status})`);
    return data;
  },
  getDocumentBlobUrl: async (workspaceId, projectId, documentId) => {
    const res = await authFetch(`${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/documents/${documentId}/file`);
    if (!res.ok) throw new Error(`Failed to load file (${res.status})`);
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  // Multipart upload — bypasses the JSON request() helper since the body isn't JSON.
  uploadAttachment: async (workspaceId, projectId, taskId, file) => {
    const form = new FormData();
    form.append("file", file);
    const res = await authFetch(`${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/attachments`, {
      method: "POST",
      body: form,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) throw new Error(data?.error || `Upload failed (${res.status})`);
    return data;
  },

  getAttachmentBlobUrl: async (workspaceId, projectId, taskId, attachmentId) => {
    const res = await authFetch(`${API_URL}/api/workspaces/${workspaceId}/projects/${projectId}/tasks/${taskId}/attachments/${attachmentId}/file`);
    if (!res.ok) throw new Error(`Failed to load file (${res.status})`);
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  downloadTeamReport: (workspaceId, opts = {}) => downloadReport(workspaceId, "team.docx", opts),
  // One project, everything on it in date order.
  downloadProjectReport: (workspaceId, opts = {}) => downloadReport(workspaceId, "project.docx", opts),

  getNotifications: () => request("/notifications"),
  markNotificationRead: (id) => request(`/notifications/${id}/read`, { method: "PATCH" }),
  markAllRead: () => request("/notifications/read-all", { method: "PATCH" }),

  uploadAvatar: async (file) => {
    const form = new FormData();
    form.append("file", file);
    const res = await authFetch(`${API_URL}/api/users/me/avatar`, {
      method: "POST",
      body: form,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) throw new Error(data?.error || `Upload failed (${res.status})`);
    return data;
  },
  // Returns null when the person simply has no photo (the server answers 204
  // for that), rather than throwing — "no photo" is not an error.
  getAvatarBlobUrl: async (userId) => {
    const res = await authFetch(`${API_URL}/api/users/${userId}/avatar`);
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(`No avatar (${res.status})`);
    const blob = await res.blob();
    if (!blob.size) return null;
    return URL.createObjectURL(blob);
  },
};