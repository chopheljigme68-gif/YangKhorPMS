// Mirrors backend/src/utils/roles.js so screens only offer what the server
// will accept. The server is still the one that enforces it.
import { Shield, Crown, BadgeCheck, NotebookPen, Wallet, User, FileSignature } from "lucide-react";

export const ROLE_META = {
  executive: { label: "Executive", icon: Crown, hint: "CEO/CTO — read-only portfolio and finance dashboard" },
  admin: { label: "Admin", icon: Shield, hint: "Users, settings and project access — no finance" },
  pm: { label: "Project Manager", icon: BadgeCheck, hint: "Sets up projects; creates, assigns and reopens work" },
  ba: { label: "Business Analyst", icon: NotebookPen, hint: "Creates, assigns and reopens work in their projects" },
  procurement: { label: "Procurement", icon: FileSignature, hint: "Tenders: registration, checklists, submission and handover" },
  accounts: { label: "Accounts", icon: Wallet, hint: "Contract amounts, invoices and receipts" },
  member: { label: "Delivery", icon: User, hint: "Lead Developer, Developer, QA or DevOps — works on assigned tasks" },
};
export const ROLE_ORDER = ["executive", "admin", "pm", "ba", "procurement", "accounts", "member"];
export const roleLabel = (role) => ROLE_META[role]?.label || role;

export const isPlanner = (role) => role === "admin" || role === "pm" || role === "ba";
export const canCreateProject = (role) => role === "admin" || role === "pm";
export const seesFinance = (role) => role === "executive" || role === "accounts";
export const seesPaymentStatus = (role) => role === "pm" || role === "ba";
// Tenders (BRD v2.2 §7): Procurement and admins run them.
export const canManageTenders = (role) => role === "admin" || role === "procurement";
// Executives are never operational assignees.
export const assignable = (users) => users.filter((u) => u.role !== "executive");

// Manager rights on one project: an admin, its PM (leadId), or a PM/BA on its team.
export const canPlanProject = (viewer, project) => {
  if (!viewer || !project) return false;
  if (viewer.role === "admin") return true;
  if (project.leadId === viewer.id) return true;
  return (viewer.role === "pm" || viewer.role === "ba") && (project.memberIds || []).includes(viewer.id);
};
export const canDeleteProject = (viewer, project) =>
  viewer?.role === "admin" || (viewer?.role === "pm" && canPlanProject(viewer, project));
