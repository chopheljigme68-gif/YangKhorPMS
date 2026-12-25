/**
 * PM-Yangkhor demo data — for local development, testing and STAGING only.
 *
 *   npm run seed              add the demo data (does nothing if it's there)
 *   npm run seed -- --reset   remove the demo accounts and their workspace first
 *
 * One workspace, "Yangkhor", with an account for every role in the BRD
 * (CEO, CTO, Admin, PM, BA, Procurement, Lead Developer, Developers, QA,
 * DevOps, Accounts), tenders at every stage, UAT / warranty / AMC records,
 * projects of every type and state, tasks in every status with sub-tasks and
 * a reopened one, delivery milestones, payment milestones and receipts — so
 * every screen, the executive dashboard included, has something to show.
 *
 * Refuses to run when NODE_ENV=production: demo accounts with published
 * passwords must never reach the live system. --reset only ever deletes
 * @yangkhor.test accounts and the workspaces they created.
 *
 * All dates are relative to TODAY, so the data always looks current.
 */
require("dotenv").config();
const bcrypt = require("bcryptjs");
const { pool } = require("./pool");
const {
  createUser, getUserByEmail, createTask, createWorkspace, addWorkspaceMember, setMemberRole,
  createProject, setProjectLead, addProjectMember, createMilestone, addStatusHistory,
  createPaymentMilestone, addReceipt, setProjectContract,
  createMeeting, upsertActivityLog,
} = require("./db");

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed demo data with NODE_ENV=production.");
  process.exit(1);
}

// .test is a reserved domain: these addresses can never receive real mail.
const DOMAIN = "yangkhor.test";
const PASSWORDS = {
  admin: "Admin@1234", executive: "Exec@1234", pm: "Manager@1234", ba: "Analyst@1234",
  accounts: "Accounts@1234", member: "Member@1234", procurement: "Procure@1234",
};
const PEOPLE = [
  { key: "karma", name: "Karma Dorji", title: "System Administrator", role: "admin", superAdmin: true },
  { key: "sangay", name: "Sangay Wangchuk", title: "Chief Executive Officer", role: "executive" },
  { key: "jigme", name: "Jigme Namgyel", title: "Chief Technology Officer", role: "executive" },
  { key: "pema", name: "Pema Choden", title: "Project Manager", role: "pm" },
  { key: "kinley", name: "Kinley Wangmo", title: "Project Manager", role: "pm" },
  { key: "deki", name: "Deki Lhamo", title: "Business Analyst", role: "ba" },
  { key: "tshering", name: "Tshering Wangdi", title: "Lead Developer", role: "member" },
  { key: "sonam", name: "Sonam Yangzom", title: "Software Developer", role: "member" },
  { key: "ugyen", name: "Ugyen Tenzin", title: "Software Developer", role: "member" },
  { key: "nima", name: "Nima Lhendup", title: "QA Engineer", role: "member" },
  { key: "tashi", name: "Tashi Phuntsho", title: "DevOps Engineer", role: "member" },
  { key: "dechen", name: "Dechen Wangmo", title: "Accounts Officer", role: "accounts" },
  { key: "yeshi", name: "Yeshi Lhamo", title: "Procurement Officer", role: "procurement" },
].map((p) => ({ ...p, email: `${p.key}@${DOMAIN}` }));

// Calendar dates in Bhutan time, offset from today.
const TZ_OFFSET_MS = 6 * 3600 * 1000;
const day = (offset) => new Date(Date.now() + TZ_OFFSET_MS + offset * 864e5).toISOString().slice(0, 10);
const ago = (days) => `now() - interval '${Number(days)} days'`;

async function reset() {
  const { rows } = await pool.query("SELECT id FROM users WHERE email LIKE $1", [`%@${DOMAIN}`]);
  const ids = rows.map((r) => r.id);
  if (!ids.length) { console.log("Nothing to reset."); return; }
  const ws = await pool.query("DELETE FROM workspaces WHERE created_by = ANY($1) RETURNING name", [ids]);
  await pool.query("DELETE FROM users WHERE id = ANY($1)", [ids]);
  console.log(`Removed ${ids.length} demo accounts and ${ws.rowCount} workspace(s): ${ws.rows.map((r) => r.name).join(", ") || "none"}.`);
}

async function main() {
  if (process.argv.includes("--reset")) await reset();
  if (await getUserByEmail(PEOPLE[0].email)) {
    console.log(`Demo data already present (${PEOPLE[0].email} exists) — nothing to do. Use --reset to start again.`);
    return;
  }

  // ---- people ----
  const hash = Object.fromEntries(Object.entries(PASSWORDS).map(([k, v]) => [k, bcrypt.hashSync(v, 10)]));
  const U = {};
  for (const p of PEOPLE) {
    U[p.key] = (await createUser({ name: p.name, email: p.email, passwordHash: hash[p.role], defaultTitle: p.title })).id;
  }
  await pool.query("UPDATE users SET is_platform_admin = true WHERE id = $1", [U.karma]);

  // ---- the workspace ----
  const ws = await createWorkspace({ name: "Yangkhor", createdBy: U.karma }); // Karma = admin
  await pool.query("UPDATE workspace_members SET title = $1 WHERE workspace_id = $2 AND user_id = $3", ["System Administrator", ws, U.karma]);
  for (const p of PEOPLE.slice(1)) {
    await addWorkspaceMember({ workspaceId: ws, userId: U[p.key], title: p.title });
    if (p.role !== "member") await setMemberRole(ws, U[p.key], p.role);
  }

  // ---- projects ----
  const project = async (name, o) => {
    const p = await createProject({
      workspaceId: ws, name, description: o.description || "", startDate: day(o.start), deadline: o.deadline != null ? day(o.deadline) : null,
      createdBy: U[o.pm], memberIds: o.team.map((k) => U[k]), clientName: o.client || "", projectType: o.type,
      contractRef: o.ref || "", health: o.health,
    });
    await setProjectLead(p.id, U[o.pm]);
    if (o.status) await pool.query("UPDATE projects SET status = $1 WHERE id = $2", [o.status, p.id]);
    if (o.completedDaysAgo != null) {
      await pool.query(`UPDATE projects SET completed_at = ${ago(o.completedDaysAgo)}, completed_by = $1 WHERE id = $2`, [U[o.pm], p.id]);
    }
    if (o.contract != null) await setProjectContract(p.id, { contractValue: o.contract, currency: "BTN" });
    return p.id;
  };

  const P = {
    damc: await project("DAMC Collaboration Dashboard", {
      client: "Dept. of Agricultural Marketing & Cooperatives", type: "new_development", ref: "DAMC/ICT/2026/014",
      description: "Project management and collaboration system for DAMC staff.",
      pm: "pema", team: ["deki", "tshering", "sonam", "nima", "tashi"], start: -75, deadline: 20, health: "on_track", contract: 1850000,
    }),
    qr: await project("Dynamic QR Certificates", {
      client: "Druk Skills Institute", type: "enhancement", ref: "DSI/PO/2026/031",
      description: "Tamper-proof QR codes on issued certificates, with a public verification page.",
      pm: "kinley", team: ["deki", "ugyen", "sonam", "nima"], start: -40, deadline: -5, health: "at_risk", contract: 640000,
    }),
    o2cs: await project("Online Complaints System (O2CS)", {
      client: "National Integrity Commission", type: "new_development", ref: "NIC/ToR/2026/007",
      description: "Online intake, case workflow and escalation for public complaints.",
      pm: "pema", team: ["deki", "tshering", "ugyen", "nima", "tashi"], start: -120, deadline: 45, health: "off_track", contract: 3200000,
    }),
    web: await project("Yangkhor Website Revamp", {
      type: "internal", description: "New public website for Yangkhor Private Limited.",
      pm: "kinley", team: ["deki", "sonam", "tashi"], start: -20, deadline: 30, health: "on_track",
    }),
    hrms: await project("HRMS Annual Maintenance 2026", {
      client: "Thimphu Logistics Co.", type: "amc", ref: "TLC/AMC/2026",
      description: "Annual maintenance contract: patching, support tickets, quarterly health checks.",
      pm: "kinley", team: ["tashi", "ugyen"], start: -300, deadline: 65, health: "on_track", contract: 480000,
    }),
    lms: await project("Learning Portal — Warranty", {
      client: "Paro Valley College", type: "warranty", ref: "PVC/2025/112",
      description: "Warranty period for the learning portal delivered last year.",
      pm: "pema", team: ["sonam", "nima"], start: -200, deadline: -15, health: "on_track", contract: 900000, completedDaysAgo: 12,
    }),
    mobile: await project("Tourism Mobile App", {
      client: "Druk Tourism Board", type: "new_development", ref: "DTB/2026/019",
      description: "Visitor guide app. On hold until the client confirms the content budget.",
      pm: "pema", team: ["sonam", "tshering"], start: -160, deadline: 60, health: "not_assessed", contract: 1200000, status: "on_hold",
    }),
    erp: await project("Inventory ERP Integration", {
      client: "Thimphu Logistics Co.", type: "enhancement",
      description: "Cancelled by the client after the scoping phase.",
      pm: "kinley", team: ["tshering"], start: -90, deadline: -30, health: "not_assessed", status: "cancelled",
    }),
  };

  // Sidebar folders, so the explorer tree has something in it.
  const folder = async (name) => (await pool.query(
    "INSERT INTO project_folders (workspace_id, name, created_by) VALUES ($1, $2, $3) RETURNING id", [ws, name, U.karma]
  )).rows[0].id;
  const F = { client: await folder("Client Projects"), support: await folder("Support & AMC"), internal: await folder("Internal") };
  for (const [pid, fid] of [[P.damc, F.client], [P.qr, F.client], [P.o2cs, F.client], [P.mobile, F.client], [P.erp, F.client],
    [P.hrms, F.support], [P.lms, F.support], [P.web, F.internal]]) {
    await pool.query("UPDATE projects SET folder_id = $1 WHERE id = $2", [fid, pid]);
  }

  // ---- tasks ----
  // Offsets are days from today. done = completed that many days ago.
  let count = 0;
  const task = async (projectId, title, o) => {
    const status = o.done != null ? "done" : (o.status || "todo");
    const t = await createTask({
      title, description: o.description || "", status, priority: o.urgent ? "high" : "medium",
      assigneeId: U[o.who], assignee2Id: o.who2 ? U[o.who2] : null, createdBy: U[o.by || "pema"],
      due: o.due != null ? day(o.due) : null, dueTime: o.time || null, endTime: o.endTime || null,
      workspaceId: ws, projectId, parentId: o.parent || null,
    });
    const created = o.created ?? 14;
    await pool.query(
      `UPDATE tasks SET created_at = ${ago(created)},
         completed_at = CASE WHEN $1::int IS NULL THEN NULL ELSE ($2::date + time '15:00') AT TIME ZONE 'Asia/Thimphu' END
       WHERE id = $3`,
      [o.done ?? null, o.done != null ? day(-o.done) : null, t.id]
    );
    for (const k of [o.who, o.who2]) if (k) await addProjectMember(projectId, U[k]);
    await addStatusHistory({ taskId: t.id, to: "todo", changedBy: U[o.by || "pema"], reason: "Created" });
    if (status !== "todo") await addStatusHistory({ taskId: t.id, from: "todo", to: status, changedBy: U[o.who] });
    await pool.query(
      "UPDATE task_status_history SET created_at = CASE WHEN reason = 'Created' THEN " + ago(created) + " ELSE " + ago(o.done ?? Math.max(created - 2, 0)) + " END WHERE task_id = $1",
      [t.id]
    );
    count += 1;
    return t.id;
  };
  const comment = (taskId, who, body, daysAgo) => pool.query(
    `INSERT INTO task_comments (task_id, user_id, body, created_at) VALUES ($1, $2, $3, ${ago(daysAgo)})`,
    [taskId, U[who], body]
  );

  // DAMC — on track, mid-delivery
  await task(P.damc, "Requirements sign-off (SRS v1.2)", { who: "deki", due: -58, done: 60, created: 74 });
  await task(P.damc, "Database schema and migrations", { who: "tshering", due: -45, done: 46, created: 60 });
  const board = await task(P.damc, "Task board with sub-tasks", { who: "sonam", due: 3, status: "in_progress", created: 21, description: "Board and list layouts, sub-tasks as real tasks, progress on the parent." });
  await task(P.damc, "Sub-task API", { who: "tshering", due: -4, done: 6, parent: board, created: 21 });
  await task(P.damc, "Board drag and drop", { who: "sonam", due: 2, status: "in_progress", parent: board, created: 20 });
  await task(P.damc, "Sub-task progress chip", { who: "sonam", due: 4, parent: board, created: 20 });
  await task(P.damc, "UAT test cases", { who: "nima", by: "deki", due: 8, created: 10 });
  await task(P.damc, "Staging deployment on the VM", { who: "tashi", due: -11, done: 10, created: 25 });
  const ssl = await task(P.damc, "Production SSL and Nginx", { who: "tashi", due: -2, status: "blocked", urgent: true, created: 12 });
  await comment(ssl, "tashi", "Blocked: waiting for DAMC to point the domain at the VM's public IP.", 3);
  await task(P.damc, "Demo to DAMC management", { who: "pema", by: "pema", who2: "deki", due: 6, time: "10:00", endTime: "11:30", created: 5 });

  // A reopened task, with its history: completed, then reopened by the PM.
  const login = await task(P.damc, "Fix login redirect loop", { who: "sonam", due: -1, status: "in_progress", urgent: true, created: 9 });
  await pool.query("DELETE FROM task_status_history WHERE task_id = $1 AND reason <> 'Created'", [login]);
  for (const [from, to, who, reason, d] of [
    ["todo", "in_progress", "sonam", "", 8], ["in_progress", "done", "sonam", "", 6],
    ["done", "in_progress", "pema", "Still loops on Safari after sign-in — see Nima's QA notes.", 4],
  ]) {
    await pool.query(
      `INSERT INTO task_status_history (task_id, from_status, to_status, reason, changed_by, created_at) VALUES ($1, $2, $3, $4, $5, ${ago(d)})`,
      [login, from, to, reason, U[who]]
    );
  }
  await comment(login, "nima", "Reproduced on Safari 17: the session cookie is dropped after the redirect.", 5);
  await comment(login, "pema", "Reopened: Still loops on Safari after sign-in — see Nima's QA notes.", 4);

  // QR — past its deadline, at risk
  await task(P.qr, "QR signing service", { who: "ugyen", by: "kinley", due: -6, status: "in_progress", urgent: true, created: 35 });
  await task(P.qr, "Certificate verification page", { who: "sonam", by: "kinley", due: -10, done: 12, created: 35 });
  await task(P.qr, "Load test: 5,000 scans a minute", { who: "nima", by: "deki", due: -3, created: 20 });
  await task(P.qr, "CR-03: bilingual certificates", { who: "deki", by: "kinley", due: 10, status: "on_hold", created: 8, description: "Waiting for the client to approve the change request." });

  // O2CS — off track
  await task(P.o2cs, "Complaint intake form", { who: "ugyen", due: -28, done: 30, created: 100 });
  const engine = await task(P.o2cs, "Case workflow engine", { who: "tshering", due: -10, status: "in_progress", urgent: true, created: 70 });
  await task(P.o2cs, "Case state machine", { who: "tshering", due: -22, done: 20, parent: engine, created: 70 });
  await task(P.o2cs, "Escalation rules", { who: "tshering", due: -4, status: "in_progress", parent: engine, created: 70 });
  await task(P.o2cs, "Audit trail", { who: "ugyen", due: 5, parent: engine, created: 69 });
  const vapt = await task(P.o2cs, "Fix VAPT findings (3 high)", { who: "tashi", due: 3, status: "blocked", urgent: true, created: 14 });
  await comment(vapt, "tashi", "Blocked until the client's security team shares the full VAPT report.", 2);
  await task(P.o2cs, "Regression test suite", { who: "nima", by: "deki", due: 12, status: "in_progress", created: 18 });

  // Website — internal
  await task(P.web, "Homepage design", { who: "sonam", by: "kinley", due: 5, status: "in_progress", created: 15 });
  await task(P.web, "Services page content", { who: "deki", by: "kinley", due: 9, created: 12 });
  await task(P.web, "Hosting and CDN setup", { who: "tashi", by: "kinley", due: 12, created: 10 });

  // HRMS AMC — support work
  await task(P.hrms, "Monthly patching — December", { who: "tashi", by: "kinley", due: -3, done: 3, created: 20 });
  await task(P.hrms, "Ticket #142: payroll report totals wrong", { who: "ugyen", by: "kinley", due: 1, status: "in_progress", urgent: true, created: 4 });
  await task(P.hrms, "Quarterly health check", { who: "tashi", by: "kinley", due: 20, created: 6 });

  // Learning portal — completed project
  for (const [i, [title, who]] of [["Warranty fix: quiz timer", "sonam"], ["Warranty fix: PDF export", "sonam"], ["Warranty close-out test", "nima"]].entries()) {
    await task(P.lms, title, { who, due: -40 + i * 10, done: 40 - i * 10, created: 60 });
  }

  // Tourism app — on hold
  await task(P.mobile, "App wireframes", { who: "sonam", due: -120, done: 118, created: 150 });
  await task(P.mobile, "API contract with the content team", { who: "tshering", due: -60, status: "on_hold", created: 130 });

  // ---- meetings and daily activity logs (everyone but the CEO/CTO) ----
  const meeting = (who, offset, start, end, title, o = {}) => createMeeting({
    workspaceId: ws, userId: U[who], date: day(offset), start, end, title, location: o.where || "", notes: o.notes || "",
    projectId: o.project || null, attendeeIds: (o.with || []).map((k) => U[k]),
  });
  await meeting("pema", 0, "09:30", "10:00", "DAMC daily stand-up", { project: P.damc, where: "Meet", with: ["deki", "tshering", "sonam", "nima", "tashi"] });
  await meeting("pema", 0, "14:00", "15:00", "O2CS escalation review with NIC", { project: P.o2cs, where: "NIC office", with: ["deki", "tshering"], notes: "Agree the escalation rules before the workflow engine is finished." });
  await meeting("kinley", 0, "11:00", "11:45", "QR change request CR-03", { project: P.qr, where: "Zoom", with: ["deki", "ugyen"] });
  await meeting("deki", 1, "10:00", "12:00", "UAT walkthrough with DAMC", { project: P.damc, where: "DAMC, Thimphu", with: ["pema", "nima"] });
  await meeting("tashi", 1, "15:00", "15:30", "VAPT report handover", { project: P.o2cs, where: "Phone" });
  await meeting("dechen", 0, "16:00", "16:30", "Invoice follow-up: DSI", { project: P.qr });
  await meeting("karma", 2, "09:00", "10:00", "Monthly IT review", { with: ["pema", "kinley"] });
  await meeting("pema", -1, "09:30", "10:00", "DAMC daily stand-up", { project: P.damc, where: "Meet", with: ["deki", "tshering", "sonam", "nima", "tashi"] });
  await meeting("sonam", -1, "16:00", "16:30", "Board UX review", { project: P.damc, with: ["tshering"] });

  const did = (text, o = {}) => ({ type: "text", text, time: o.at || "", projectId: o.project || null, notes: o.notes || "", status: o.pending ? "pending" : "done" });
  const log = (who, offset, items) => upsertActivityLog({ userId: U[who], workspaceId: ws, entryDate: day(offset), content: items });
  await log("sonam", -1, [did("Drag and drop on the board: cross-column moves", { at: "10:30", project: P.damc }), did("Fixed the Safari login redirect", { at: "14:00", project: P.damc, pending: true, notes: "Cookie still dropped on 17.1" })]);
  await log("tshering", -1, [did("Escalation rules: first two levels", { at: "11:00", project: P.o2cs })]);
  await log("nima", -1, [did("Wrote 24 UAT test cases for DAMC", { project: P.damc }), did("Load test plan for QR scans", { project: P.qr, pending: true })]);
  await log("tashi", -1, [did("Patched HRMS servers (December)", { at: "09:00", project: P.hrms })]);
  await log("deki", -1, [did("Prepared the UAT walkthrough deck", { project: P.damc })]);

  // ---- delivery milestones ----
  const milestone = (projectId, title, offset, by = "pema") =>
    createMilestone({ projectId, title, description: "", targetDate: day(offset), createdBy: U[by] });
  await milestone(P.damc, "SRS approved", -55);
  await milestone(P.damc, "Staging live", -10);
  await milestone(P.damc, "UAT sign-off", 12);
  await milestone(P.damc, "Go-live", 20);
  await milestone(P.qr, "Pilot launch", -5, "kinley");
  await milestone(P.o2cs, "Phase 1 demo", -15);
  await milestone(P.o2cs, "Phase 2 UAT", 30);
  await milestone(P.web, "Design approved", 7, "kinley");
  await milestone(P.hrms, "Q4 health report", 20, "kinley");

  // ---- payment milestones (Accounts) ----
  // [title, deliverable, amount, due, invoiced (offset or null), receipts [[amount, offset]]]
  const SCHEDULES = {
    [P.damc]: [
      ["Advance on signing", "Signed contract", 370000, -70, -72, [[370000, -65]]],
      ["SRS approval", "Approved SRS v1.2", 370000, -50, -55, [[370000, -40]]],
      ["Staging delivery", "System on staging", 555000, -5, -10, [[300000, -3]]],
      ["Go-live", "Production go-live", 555000, 25, null, []],
    ],
    [P.qr]: [
      ["Advance", "Purchase order", 192000, -38, -40, [[192000, -35]]],
      ["Pilot launch", "QR certificates in pilot", 448000, -5, -6, []],
    ],
    [P.o2cs]: [
      ["Mobilisation advance", "Signed ToR", 640000, -115, -118, [[640000, -110]]],
      ["Phase 1 delivery", "Intake and case tracking", 960000, -20, -25, []],
      ["Phase 2 delivery", "Workflow and escalation", 960000, 35, null, []],
      ["Final acceptance", "Acceptance certificate", 640000, 60, null, []],
    ],
    [P.hrms]: [
      ["AMC Q1", "Q1 support", 120000, -270, -275, [[120000, -260]]],
      ["AMC Q2", "Q2 support", 120000, -180, -185, [[120000, -172]]],
      ["AMC Q3", "Q3 support", 120000, -90, -95, [[60000, -80], [60000, -50]]],
      ["AMC Q4", "Q4 support", 120000, 5, -2, []],
    ],
    [P.lms]: [
      ["Delivery", "Portal delivered", 720000, -120, -125, [[720000, -110]]],
      ["Warranty retention", "End of warranty", 180000, -15, -18, [[180000, -12]]],
    ],
    [P.mobile]: [
      ["Advance", "Signed contract", 360000, -150, -152, [[360000, -145]]],
      ["Beta release", "Beta on the stores", 480000, 40, null, []],
    ],
  };
  let paymentCount = 0;
  for (const [projectId, rows] of Object.entries(SCHEDULES)) {
    for (const [title, deliverable, amount, due, invoiced, receipts] of rows) {
      const m = await createPaymentMilestone({
        projectId, title, deliverable, amount, dueDate: day(due),
        invoiceNo: invoiced != null ? `YK-INV-${String(++paymentCount).padStart(4, "0")}` : "",
        invoicedOn: invoiced != null ? day(invoiced) : null, createdBy: U.dechen,
      });
      for (const [value, when] of receipts) {
        await addReceipt({ milestoneId: m.id, amount: value, receivedOn: day(when), reference: `RCPT-${day(when).replace(/-/g, "")}`, verifiedBy: U.dechen });
      }
    }
  }

  // ---- tenders (BRD v2.2 §7) ----
  const at = (offset, hhmm = "16:00") => `${day(offset)}T${hhmm}:00+06:00`;
  const tender = async (code, o) => {
    const { rows } = await pool.query(
      `INSERT INTO tenders (workspace_id, code, title, reference_no, client_agency, tender_type, source_url, published_on, closing_at, original_closing_at,
         owner_id, status, eligibility_criteria, eligibility_findings, bid_decision, decision_approver, decision_on, decision_reason, review_by,
         currency, estimated_value, quoted_amount, bid_security_required, bid_security_amount, bid_security_valid_until, bid_security_status,
         submitted_at, submission_method, submission_evidence, result_on, award_ref, outcome_reason, handover_to, handover_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'BTN',$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$11) RETURNING id`,
      [ws, code, o.title, o.ref || "", o.client, o.type || "development", o.url || "", o.published != null ? day(o.published) : null,
        o.closing != null ? at(o.closing) : null, o.originalClosing != null ? at(o.originalClosing) : o.closing != null ? at(o.closing) : null,
        U.yeshi, o.status, o.criteria || "", o.findings || "", o.decision || "pending", o.decision && o.decision !== "pending" ? "Sangay Wangchuk (CEO)" : "",
        o.decision && o.decision !== "pending" ? day(o.published + 2) : null, o.decisionReason || "", o.reviewBy || "",
        o.estimate ?? null, o.quoted ?? null, Boolean(o.bidSecurity), o.bidSecurity ?? null, o.bidSecurityUntil != null ? day(o.bidSecurityUntil) : null,
        o.bidSecurity ? (o.bidSecurityStatus || "pending") : "not_required",
        o.submitted != null ? at(o.submitted, "11:30") : null, o.submitted != null ? "e-GP portal" : "", o.submitted != null ? `e-GP acknowledgement ${code}-ACK` : "",
        o.result != null ? day(o.result) : null, o.award || "", o.outcome || "", o.handoverTo ? U[o.handoverTo] : null, o.handoverTo ? at(o.result + 1, "10:00") : null]);
    const id = rows[0].id;
    await pool.query("INSERT INTO tender_events (tender_id, kind, message, actor_id) VALUES ($1, 'status', $2, $3)", [id, `Registered as ${code}`, U.yeshi]);
    let pos = 0;
    for (const [title, owner, status, extra = {}] of o.items || []) {
      const parent = await pool.query(
        `INSERT INTO tender_items (tender_id, title, owner_id, status, mandatory, financial, due, completed_at, position, not_applicable, na_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [id, title, owner ? U[owner] : null, status, extra.optional ? false : true, Boolean(extra.financial), extra.due != null ? day(extra.due) : null,
          status === "done" ? new Date() : null, ++pos, Boolean(extra.na), extra.na || ""]);
      for (const [subTitle, subOwner, subStatus, subDue] of extra.subs || []) {
        await pool.query(`INSERT INTO tender_items (tender_id, parent_id, title, owner_id, status, mandatory, due, completed_at, position)
                          VALUES ($1, $2, $3, $4, $5, true, $6, $7, $8)`,
          [id, parent.rows[0].id, subTitle, U[subOwner], subStatus, subDue != null ? day(subDue) : null, subStatus === "done" ? new Date() : null, ++pos]);
      }
    }
    return id;
  };
  const egp = await tender("TND-2026-001", {
    title: "e-Procurement Portal Upgrade", ref: "MoF/DPP/ICT/2026/07", client: "Ministry of Finance, Dept. of Procurement & Properties",
    published: -12, closing: 6, originalClosing: 3, status: "in_preparation", decision: "bid", estimate: 4500000, bidSecurity: 90000, bidSecurityUntil: 96,
    criteria: "5 years' experience; 2 similar government systems; valid trade licence and tax clearance.",
    findings: "Eligible: O2CS and Dynamic QR count as similar systems.",
    items: [
      ["Technical proposal", "deki", "in_progress", { due: 4, subs: [["Methodology and approach", "deki", "done", 2], ["Workplan and staffing schedule", "pema", "in_progress", 3], ["Compliance matrix", "deki", "todo", 4]] }],
      ["Key staff CVs", "tshering", "done", { due: 2 }],
      ["Company certificates (trade licence, tax clearance)", "yeshi", "done", { due: 1 }],
      ["Costing and financial proposal", "dechen", "todo", { due: 5, financial: true }],
      ["Bid security from bank", "dechen", "in_progress", { due: 4, financial: true }],
      ["Client reference letters", "yeshi", "todo", { optional: true, due: 5 }],
      ["Joint-venture agreement", null, "todo", { na: "Bidding alone" }],
    ],
  });
  await pool.query("INSERT INTO tender_events (tender_id, kind, message, detail, actor_id) VALUES ($1, 'deadline', $2, $3, $4)",
    [egp, "Deadline changed: Addendum No. 2 extended the submission deadline", { from: at(3), to: at(6), reason: "Addendum No. 2 extended the submission deadline" }, U.yeshi]);
  await tender("TND-2026-002", {
    title: "School Management Information System Enhancement", ref: "MoESD/EMIS/2026/11", client: "Ministry of Education and Skills Development",
    type: "enhancement", published: -40, closing: -5, status: "under_evaluation", decision: "bid", reviewBy: "Jigme Namgyel (CTO)",
    estimate: 2800000, quoted: 2650000, submitted: -6,
    items: [["Technical proposal", "deki", "done"], ["Financial proposal", "dechen", "done", { financial: true }], ["CVs and experience", "tshering", "done"]],
  });
  await tender("TND-2026-003", {
    title: "Tourism Council Website and AMC", ref: "TCB/ICT/2026/22", client: "Tourism Council of Bhutan", type: "amc",
    published: -60, closing: -25, status: "awarded", decision: "bid", reviewBy: "Sangay Wangchuk (CEO)", estimate: 1500000, quoted: 1380000,
    submitted: -26, result: -3, award: "LOI/TCB/2026/22", handoverTo: "kinley",
    items: [["Technical proposal", "deki", "done"], ["Financial proposal", "dechen", "done", { financial: true }]],
  });
  await tender("TND-2026-004", {
    title: "Telecom Billing Integration", client: "Bhutan Telecom", published: -90, closing: -50, status: "unsuccessful", decision: "bid",
    reviewBy: "Jigme Namgyel (CTO)", estimate: 3200000, quoted: 3100000, submitted: -51, result: -20, outcome: "Lost on price: the winning bid was 12% lower",
    items: [["Technical proposal", "deki", "done"], ["Financial proposal", "dechen", "done", { financial: true }]],
  });
  await tender("TND-2026-005", {
    title: "Gelephu Smart City Dashboard", client: "Gelephu Mindfulness City", published: -2, closing: 25, status: "eligibility",
    criteria: "Smart-city or GIS dashboard experience; ISO 27001 preferred.", items: [],
  });
  await tender("TND-2026-006", {
    title: "National Data Warehouse", client: "Druk Holding & Investments", published: -30, closing: -10, status: "no_bid", decision: "no_bid",
    decisionReason: "Needs an Oracle partnership we don't hold", outcome: "Needs an Oracle partnership we don't hold",
  });

  // ---- delivery lifecycle (BRD v2.2 §8) ----
  const uat = async (projectId, name, o) => (await pool.query(
    `INSERT INTO uat_cycles (project_id, name, mandatory, status, planned_start, planned_end, actual_start, actual_end, client_contact, qa_id, environment, scope,
       cases_planned, cases_executed, cases_passed, cases_failed, cases_blocked, signoff_date, signoff_by, signoff_evidence, accepted_exceptions, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
    [projectId, name, o.mandatory !== false, o.status, o.ps != null ? day(o.ps) : null, o.pe != null ? day(o.pe) : null, o.as != null ? day(o.as) : null, o.ae != null ? day(o.ae) : null,
      o.contact || "", U.nima, o.env || "UAT server", o.scope || "", ...(o.cases || [0, 0, 0, 0, 0]),
      o.signoff != null ? day(o.signoff) : null, o.signedBy || "", o.evidence || "", o.exceptions || "", U.deki])).rows[0].id;
  const r1 = await uat(P.damc, "Release 1 — dashboard and tasks", { status: "in_progress", ps: -5, pe: 4, as: -5, contact: "Tandin Dorji, DAMC ICT", cases: [40, 26, 22, 4, 0], scope: "Dashboard, board, tasks, reports" });
  await uat(P.damc, "Release 2 — reports and exports", { status: "scheduled", ps: 20, pe: 30, contact: "Tandin Dorji, DAMC ICT", cases: [25, 0, 0, 0, 0] });
  await pool.query(`INSERT INTO uat_findings (cycle_id, title, severity, owner_id, target_fix, retest_status) VALUES
    ($1, 'Excel export fails above 1,000 rows', 'high', $2, $3, 'open'), ($1, 'Date filter shows month first', 'medium', $4, $5, 'fixed')`,
    [r1, U.sonam, day(2), U.ugyen, day(-1)]);
  await uat(P.qr, "Certificate issuance", {
    status: "signed_off", ps: -50, pe: -38, as: -50, ae: -37, contact: "Dorji Wangmo, Chief ICT Officer", cases: [30, 30, 29, 1, 0], signoff: -32,
    signedBy: "Dorji Wangmo, Chief ICT Officer, MoESD", evidence: "Sign-off letter MoESD/ICT/2026/88", exceptions: "Bulk re-print deferred to warranty",
  });
  await uat(P.o2cs, "Complaint intake and tracking", { status: "awaiting_signoff", ps: -14, pe: -2, as: -14, ae: -3, contact: "ACC ICT Division", cases: [55, 55, 53, 2, 0] });
  const warranty = (projectId, o) => pool.query(
    `INSERT INTO warranties (project_id, label, applicable, duration_months, trigger_event, trigger_date, confirmed_start, confirmed_end, owner_id, contract_clause, evidence, created_by)
     VALUES ($1, $2, true, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [projectId, o.label, o.months, o.trigger, o.td != null ? day(o.td) : null, o.cs != null ? day(o.cs) : null, o.ce != null ? day(o.ce) : null, U.tashi, o.clause || "", o.evidence || "", U.deki]);
  await warranty(P.qr, { label: "Contract warranty", months: 12, trigger: "go_live", td: -25, cs: -25, ce: 340, clause: "GCC 27.1: 12 months from go-live", evidence: "Go-live note MoESD/ICT/2026/91" });
  await warranty(P.o2cs, { label: "Contract warranty", months: 12, trigger: "acceptance", clause: "SCC 12: 12 months from final acceptance" });
  await warranty(P.hrms, { label: "Original system warranty", months: 12, trigger: "go_live", td: -400, cs: -400, ce: -35, evidence: "Go-live minutes 2025" });
  await pool.query(
    `INSERT INTO amc_terms (project_id, contract_ref, scope, sla, duration_months, approval_status, confirmed_start, confirmed_end, renewal_due, renewal_owner_id, support_owner_id, agreement_evidence, next_action, created_by)
     VALUES ($1, 'HRMS/AMC/2026', 'Bug fixes, patching, 40 hours of changes', 'Critical 4 h, high 1 day, normal 3 days', 12, 'approved', $2, $3, $4, $5, $6, 'Signed AMC agreement, 2026', 'Send the renewal proposal', $7)`,
    [P.hrms, day(-34), day(20), day(10), U.kinley, U.tashi, U.deki]);
  await pool.query(`INSERT INTO amc_terms (project_id, contract_ref, scope, approval_status, planned_start, next_action, created_by)
                    VALUES ($1, 'MoESD/QR/AMC', 'Support after warranty', 'not_initiated', $2, 'Raise the AMC proposal three months before warranty ends', $3)`, [P.qr, day(341), U.deki]);

  console.log(`\n✅ PM-Yangkhor demo data: workspace "Yangkhor", ${Object.keys(P).length} projects, ${count} tasks, payment schedules for ${Object.keys(SCHEDULES).length} projects.\n`);
  console.log("   Role                      Name               Email                       Password");
  console.log("   ------------------------  -----------------  --------------------------  -------------");
  for (const p of PEOPLE) {
    const label = p.superAdmin ? "Admin + Super Admin" : p.title;
    console.log(`   ${label.padEnd(24)}  ${p.name.padEnd(17)}  ${p.email.padEnd(26)}  ${PASSWORDS[p.role]}`);
  }
  console.log("\n   Demo accounts only — never seed the production database.\n");
}

main()
  .catch((err) => { console.error("Seed failed:", err); process.exitCode = 1; })
  .finally(() => pool.end());
