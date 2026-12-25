// Who may do what (Yangkhor BRD v2.2, section 3). The role values and their
// meaning are documented with the constraint in schema.sql ("roles").
const ROLES = ["admin", "executive", "pm", "ba", "procurement", "accounts", "member"];

const PLANNER_ROLES = ["admin", "pm", "ba"];
const PROJECT_CREATOR_ROLES = ["admin", "pm"];
const FINANCE_ROLES = ["executive", "accounts"]; // see amounts
const PAYMENT_STATUS_ROLES = ["pm", "ba"]; // see status, never amounts

const isExecutive = (membership) => membership?.role === "executive";

// Tenders (§7): Procurement and admins run them. Amounts and financial
// proposal files need CEO/CTO, Accounts or an explicit grant (§7.1) — an
// admin gets no finance rights by being admin.
const TENDER_MANAGER_ROLES = ["admin", "procurement"];
const canManageTenders = (membership) => TENDER_MANAGER_ROLES.includes(membership?.role);
const seesTenderFinance = (membership) =>
  ["executive", "accounts"].includes(membership?.role) || Boolean(membership?.tenderFinance);

// Manager rights on one project: an admin, the project's own PM (lead_id), or
// a PM/BA who is on the project's team. PM/BA rights are project-scoped.
function canPlanProject(membership, project, userId) {
  if (!membership || !project) return false;
  if (membership.role === "admin") return true;
  if (project.leadId === userId) return true;
  return (membership.role === "pm" || membership.role === "ba") && (project.memberIds || []).includes(userId);
}

module.exports = {
  ROLES, PLANNER_ROLES, PROJECT_CREATOR_ROLES, FINANCE_ROLES, PAYMENT_STATUS_ROLES,
  isExecutive, canPlanProject, TENDER_MANAGER_ROLES, canManageTenders, seesTenderFinance,
};
