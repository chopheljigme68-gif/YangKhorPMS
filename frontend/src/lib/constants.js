// Statuses, priorities, navigation and other fixed lists.
import {
  Briefcase, Calendar, FileSignature, FileText, GanttChartSquare, Home, Layers, LifeBuoy, ListChecks, Milestone,
  NotebookPen, Settings, ShieldCheck, Users, Wallet,
} from "lucide-react";
import { seesFinance, seesPaymentStatus } from "../roles.js";

/* ------------------------------------------------------------------ */
/* Constants                                                            */
/* ------------------------------------------------------------------ */
// To Do -> In Progress -> Completed, with Blocked and On Hold (BRD A.1).
export const STAGES = [
  { id: "todo", label: "To Do" },
  { id: "in_progress", label: "In Progress" },
  { id: "blocked", label: "Blocked" },
  { id: "on_hold", label: "On Hold" },
  { id: "done", label: "Completed" },
];

export const STATUS_LABEL = Object.fromEntries(STAGES.map((s) => [s.id, s.label]));

export const PRIORITIES = {
  low: { label: "Normal", color: "var(--pri-low)" },
  medium: { label: "Normal", color: "var(--pri-medium)" },
  high: { label: "Urgent", color: "var(--pri-high)" },
};

export const isUrgent = (level) => level === "high";

export const PROJECT_TYPES = { new_development: "New development", enhancement: "Enhancement", internal: "Internal", warranty: "Warranty", amc: "AMC" };

export const PROJECT_STATUSES = { active: "Active", on_hold: "On hold", cancelled: "Cancelled" };

export const HEALTH = {
  on_track: { label: "On track", color: "var(--success)" },
  at_risk: { label: "At risk", color: "var(--pri-medium)" },
  off_track: { label: "Off track", color: "var(--pri-high)" },
  not_assessed: { label: "Not assessed", color: "var(--text-faint)" },
};

export const FILE_UPLOADS_ENABLED = false;

export const NAV = [
  // CEO/CTO only — their landing page.
  { id: "executive", label: "Portfolio", icon: Briefcase },
  { id: "dashboard", label: "Dashboard", icon: Home },
  { id: "mytasks", label: "My Tasks", icon: ListChecks },
  { id: "board", label: "Board", icon: Layers },
  { id: "files", label: "Files", icon: FileText },
  { id: "milestones", label: "Milestones", icon: Milestone },
  // Workspace-wide, so it works with no project selected (see visibleNav).
  { id: "gantt", label: "Gantt Chart", icon: GanttChartSquare },
  { id: "team", label: "Team", icon: Users },
  { id: "calendar", label: "Calendar", icon: Calendar },
  // Everyone but the CEO/CTO: their meetings and what they did each day.
  { id: "activity", label: "Activity Log", icon: NotebookPen },
  // Accounts (edit), CEO/CTO (read), PM/BA (status only).
  { id: "payments", label: "Payments", icon: Wallet },
  // BRD v2.2: tenders (§7) and the BA/PM lifecycle register (§8).
  { id: "tenders", label: "Tenders", icon: FileSignature },
  { id: "lifecycle", label: "Lifecycle", icon: LifeBuoy },
  { id: "admin", label: "Admin Panel", icon: Settings },
  // Shown only to a Super Admin (see visibleNav).
  { id: "superadmin", label: "Super Admin", icon: ShieldCheck },
];

export const TOP_NAV_IDS = ["executive", "dashboard", "mytasks", "board", "files"];

// Views that work with no project selected.
export const WORKSPACE_VIEWS = ["executive", "dashboard", "mytasks", "team", "board", "superadmin", "gantt", "payments", "admin", "calendar", "activity", "tenders", "lifecycle"];

// Which views each role gets. Executives only see the portfolio side.
export const navFor = (role, isSuperAdmin) => NAV.filter((n) => {
  if (role === "executive") return n.id === "executive" || n.id === "payments";
  if (n.id === "executive") return false;
  if (n.id === "payments") return seesFinance(role) || seesPaymentStatus(role);
  if (n.id === "admin") return role === "admin";
  // Everyone else may be given tender work; the page shows only theirs.
  if (n.id === "tenders") return true;
  if (n.id === "lifecycle") return role === "admin" || role === "pm" || role === "ba";
  if (n.id === "superadmin") return isSuperAdmin;
  return true;
});

export const NOTIF_LABEL = {
  assigned: "assigned you a task",
  reassigned: "reassigned a task to you",
  moved: "task moved",
  shipped: "task shipped",
  role: "role updated",
  removed: "removed from workspace",
  comment: "new comment",
  link: "new link",
  invited: "added to workspace",
  due_soon: "due soon",
  tender: "tender",
  lifecycle: "UAT / warranty / AMC",
  reminder: "reminder",
  reopened: "task reopened",
  blocked: "task blocked",
  payment: "payment status",
  meeting: "added to a meeting",
};

export const POST_SUGGESTIONS = [
  "Founder", "Director", "Manager", "Team Lead",
  "Product Designer", "Product Manager", "Software Engineer", "QA Engineer",
  "Marketing Lead", "Sales Lead", "Operations Lead", "Analyst",
];
