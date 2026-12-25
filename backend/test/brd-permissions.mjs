// Role and permission checks for the BRD v1.0 core release, against a running
// API with fresh demo data. Local or staging only, never production:
//
//   npm run seed -- --reset && npm run dev        (one terminal)
//   node test/brd-permissions.mjs                 (another)
//
// API_URL overrides http://localhost:4100/api. Exits non-zero on any failure.

const API = process.env.API_URL || "http://localhost:4100/api";
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log("FAIL:", msg); } };
async function call(token, method, path, body) {
  const r = await fetch(API + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const login = async (email, password) => (await call(null, "POST", "/auth/login", { email, password })).data.token;
const T = {
  karma: await login("karma@yangkhor.test", "Admin@1234"),
  sangay: await login("sangay@yangkhor.test", "Exec@1234"),
  pema: await login("pema@yangkhor.test", "Manager@1234"),
  kinley: await login("kinley@yangkhor.test", "Manager@1234"),
  deki: await login("deki@yangkhor.test", "Analyst@1234"),
  sonam: await login("sonam@yangkhor.test", "Member@1234"),
  ugyen: await login("ugyen@yangkhor.test", "Member@1234"),
  dechen: await login("dechen@yangkhor.test", "Accounts@1234"),
};
for (const [k, v] of Object.entries(T)) ok(v, `login ${k}`);

const wsRes = await call(T.pema, "GET", "/workspaces");
ok(wsRes.data.workspaces.length === 1 && wsRes.data.workspaces[0].name === "Yangkhor", "one workspace named Yangkhor");
const ws = wsRes.data.workspaces[0].id;
ok((await call(T.karma, "POST", "/workspaces", { name: "Second" })).status === 403, "workspace creation off in single mode");
ok((await call(T.karma, "GET", "/workspaces")).data.workspaces.length === 1, "super admin still sees one workspace");

const members = (await call(T.karma, "GET", `/workspaces/${ws}/members`)).data.members;
const id = Object.fromEntries(members.map((m) => [m.email.split("@")[0], m.id]));
const projects = (await call(T.pema, "GET", `/workspaces/${ws}/projects`)).data.projects;
const P = Object.fromEntries(projects.map((p) => [p.name.split(" ")[0].toLowerCase(), p]));
ok(projects[0].contractValue === undefined, "project list carries no contract value");
ok(Array.isArray(P.damc.memberIds) && P.damc.clientName, "project list has memberIds and client");

// ---- executive
ok((await call(T.sangay, "GET", `/workspaces/${ws}/tasks`)).status === 403, "exec: no task list");
ok((await call(T.sangay, "GET", `/workspaces/${ws}/projects/${P.damc.id}/tasks`)).status === 403, "exec: no project tasks");
ok((await call(T.sangay, "GET", `/workspaces/${ws}/activity-log/mine`)).status === 403, "exec: no activity log");
ok((await call(T.sangay, "POST", `/workspaces/${ws}/projects`, { name: "X" })).status === 403, "exec: read-only (create project)");
ok((await call(T.sangay, "PATCH", `/workspaces/${ws}/members/${id.sangay}/title`, { title: "CEO" })).status === 403, "exec: read-only (title)");
const summary = await call(T.sangay, "GET", `/workspaces/${ws}/executive/summary`);
ok(summary.status === 200 && summary.data.projects.length === 8 && summary.data.payments.some((p) => p.amount > 0), "exec: summary with amounts");
ok(summary.data.projects.find((p) => p.name.startsWith("DAMC")).contractValue === 1850000, "exec: contract value present");
const execPay = await call(T.sangay, "GET", `/workspaces/${ws}/payments`);
ok(execPay.data.amounts === true && execPay.data.milestones[0].amount !== undefined, "exec: payments with amounts");
ok((await call(T.sangay, "POST", `/workspaces/${ws}/payments/milestones`, { projectId: P.damc.id, title: "x", amount: 1 })).status === 403, "exec: can't edit payments");

// ---- non-exec can't reach executive summary
for (const k of ["karma", "pema", "dechen", "sonam"]) ok((await call(T[k], "GET", `/workspaces/${ws}/executive/summary`)).status === 403, `${k}: no executive summary`);

// ---- payments privacy
const pmPay = await call(T.pema, "GET", `/workspaces/${ws}/payments`);
ok(pmPay.status === 200 && pmPay.data.amounts === false, "pm: status-only payments");
const pmJson = JSON.stringify(pmPay.data.milestones);
ok(!/amount|received|invoiceNo|invoicedOn|lastReceivedOn/.test(pmJson), "pm: no amount/invoice fields leak");
ok(pmPay.data.milestones.every((m) => [P.damc.id, P.online.id, P.learning.id, P.tourism.id].includes(m.projectId)), "pm: only own projects");
ok(pmPay.data.milestones.some((m) => m.status === "partially_paid"), "pm: sees Partially Paid status");
ok((await call(T.pema, "GET", `/workspaces/${ws}/payments/contracts`)).status === 403, "pm: no contracts");
ok((await call(T.pema, "GET", `/workspaces/${ws}/payments/milestones/${pmPay.data.milestones[0].id}/receipts`)).status === 403, "pm: no receipts");
ok((await call(T.karma, "GET", `/workspaces/${ws}/payments`)).status === 403, "admin: no finance access");
ok((await call(T.sonam, "GET", `/workspaces/${ws}/payments`)).status === 403, "developer: no finance access");
const kinleyPay = await call(T.kinley, "GET", `/workspaces/${ws}/payments`);
ok(kinleyPay.data.milestones.every((m) => [P.dynamic.id, P.hrms.id, P.yangkhor.id, P.inventory.id].includes(m.projectId)), "kinley: only own projects");

// ---- accounts
const newM = await call(T.dechen, "POST", `/workspaces/${ws}/payments/milestones`, { projectId: P.yangkhor.id, title: "Test milestone", amount: 1000, dueDate: "2026-01-10" });
ok(newM.status === 201 && newM.data.milestone.status === "scheduled", "accounts: create payment milestone");
const mid = newM.data.milestone.id;
ok((await call(T.dechen, "POST", `/workspaces/${ws}/payments/milestones/${mid}/receipts`, { amount: 1500, receivedOn: "2026-01-11" })).status === 400, "accounts: receipt over balance rejected");
ok((await call(T.dechen, "POST", `/workspaces/${ws}/payments/milestones/${mid}/receipts`, { amount: 10, receivedOn: "2099-01-01" })).status === 400, "accounts: future receipt rejected");
let r1 = await call(T.dechen, "POST", `/workspaces/${ws}/payments/milestones/${mid}/receipts`, { amount: 400, receivedOn: "2026-01-11" });
ok(r1.data.milestone.status === "partially_paid", "accounts: partial receipt -> Partially Paid");
r1 = await call(T.dechen, "POST", `/workspaces/${ws}/payments/milestones/${mid}/receipts`, { amount: 600, receivedOn: "2026-01-12" });
ok(r1.data.milestone.status === "paid", "accounts: full receipts -> Paid");
const kNotes = (await call(T.kinley, "GET", "/notifications")).data.notifications;
ok(kNotes.some((n) => n.type === "payment" && /now Paid/.test(n.message) && !/\d{3}/.test(n.message.replace(/\(.*\)/, ""))), "pm notified of payment status, no amounts");
const del = await call(T.dechen, "DELETE", `/workspaces/${ws}/payments/receipts/${r1.data.receipts[1].id}`);
ok(del.data.milestone.status === "partially_paid", "accounts: deleting a receipt corrects the status");
ok((await call(T.dechen, "PUT", `/workspaces/${ws}/payments/contracts/${P.yangkhor.id}`, { contractValue: 50000, currency: "BTN" })).status === 200, "accounts: set contract value");
ok((await call(T.pema, "PUT", `/workspaces/${ws}/payments/contracts/${P.damc.id}`, { contractValue: 1 })).status === 403, "pm: can't set contract value");
ok((await call(T.dechen, "DELETE", `/workspaces/${ws}/payments/milestones/${mid}`)).status === 204, "accounts: delete milestone");

// ---- task creation rights
ok((await call(T.pema, "POST", `/workspaces/${ws}/projects/${P.damc.id}/tasks`, { title: "PM task", assigneeId: id.sonam })).status === 201, "pm: create in own project");
ok((await call(T.pema, "POST", `/workspaces/${ws}/projects/${P.dynamic.id}/tasks`, { title: "x", assigneeId: id.sonam })).status === 403, "pm: not in someone else's project");
ok((await call(T.deki, "POST", `/workspaces/${ws}/projects/${P.yangkhor.id}/tasks`, { title: "BA task", assigneeId: id.tashi })).status === 201, "ba: create in a project she's on");
ok((await call(T.deki, "POST", `/workspaces/${ws}/projects/${P.hrms.id}/tasks`, { title: "x", assigneeId: id.tashi })).status === 403, "ba: not in a project she's not on");
ok((await call(T.sonam, "POST", `/workspaces/${ws}/projects/${P.damc.id}/tasks`, { title: "x", assigneeId: id.sonam })).status === 403, "developer: can't create tasks");
const toExec = await call(T.pema, "POST", `/workspaces/${ws}/projects/${P.damc.id}/tasks`, { title: "x", assigneeId: id.sangay });
ok(toExec.status === 400 && /executive/.test(toExec.data.error), "can't assign to an executive");
ok((await call(T.karma, "POST", `/workspaces/${ws}/projects/${P.hrms.id}/tasks`, { title: "Admin task", assigneeId: id.ugyen })).status === 201, "admin: create anywhere");
// assigning puts the person on the team
const ws2 = await call(T.pema, "POST", `/workspaces/${ws}/projects/${P.damc.id}/tasks`, { title: "Ugyen helps", assigneeId: id.ugyen });
const damcNow = (await call(T.pema, "GET", `/workspaces/${ws}/projects`)).data.projects.find((p) => p.id === P.damc.id);
ok(damcNow.memberIds.includes(id.ugyen), "assignee added to project team");
ok((await call(T.pema, "POST", `/workspaces/${ws}/projects`, { name: "PM Project", clientName: "ACME", projectType: "enhancement" })).status === 201, "pm: create project");
ok((await call(T.deki, "POST", `/workspaces/${ws}/projects`, { name: "BA Project" })).status === 403, "ba: can't create project");
ok((await call(T.sonam, "POST", `/workspaces/${ws}/projects`, { name: "Dev Project" })).status === 403, "developer: can't create project");

// ---- developer workflow
const tasks = (await call(T.sonam, "GET", `/workspaces/${ws}/tasks`)).data.tasks;
const mine = tasks.find((t) => t.title === "Sub-task progress chip");
const notMine = tasks.find((t) => t.title === "UAT test cases");
const parent = tasks.find((t) => t.title === "Task board with sub-tasks");
const tp = (t) => `/workspaces/${ws}/projects/${t.projectId}/tasks/${t.id}`;
ok((await call(T.sonam, "PATCH", tp(mine), { status: "in_progress" })).status === 200, "dev: move own task to In Progress");
ok((await call(T.sonam, "PATCH", tp(mine), { title: "renamed" })).status === 403, "dev: can't rename own task");
ok((await call(T.sonam, "PATCH", tp(mine), { due: "2030-01-01" })).status === 403, "dev: can't move own due date");
ok((await call(T.sonam, "PATCH", tp(mine), { status: "in_progress", title: mine.title, due: mine.due })).status === 200, "dev: unchanged fields alongside status are fine");
ok((await call(T.sonam, "PATCH", tp(notMine), { status: "in_progress" })).status === 403, "dev: can't touch someone else's task");
const parentDone = await call(T.sonam, "PATCH", tp(parent), { status: "done" });
ok(parentDone.status === 400 && /sub-task/.test(parentDone.data.error), "parent can't complete with open sub-tasks");
ok((await call(T.sonam, "PATCH", tp(mine), { status: "done" })).status === 200, "dev: complete own task");
const pemaNotes = (await call(T.pema, "GET", "/notifications")).data.notifications;
ok(pemaNotes.some((n) => n.type === "shipped" && n.taskId === mine.id), "pm notified on completion");
const dekiNotes = (await call(T.deki, "GET", "/notifications")).data.notifications;
ok(dekiNotes.some((n) => n.type === "shipped" && n.taskId === mine.id), "ba notified on completion");
ok((await call(T.sonam, "PATCH", tp(mine), { status: "todo" })).status === 403, "dev: can't reopen completed work");
ok((await call(T.pema, "PATCH", tp(mine), { status: "in_progress" })).status === 400, "pm: reopen needs a reason");
ok((await call(T.pema, "PATCH", tp(mine), { status: "in_progress", reopenReason: "Chip overlaps on mobile" })).status === 200, "pm: reopen with reason");
const hist = (await call(T.sonam, "GET", tp(mine) + "/history")).data.history;
ok(hist.some((h) => h.fromStatus === "in_progress" && h.toStatus === "done") && hist.some((h) => h.fromStatus === "done" && h.reason === "Chip overlaps on mobile"), "history keeps completion and reopen reason");
const comments = (await call(T.sonam, "GET", tp(mine) + "/comments")).data.comments;
ok(comments.some((c) => c.body === "Reopened: Chip overlaps on mobile"), "reopen reason on the thread");
const sonamNotes = (await call(T.sonam, "GET", "/notifications")).data.notifications;
ok(sonamNotes.some((n) => n.type === "reopened" && n.taskId === mine.id), "owner notified of reopen");
ok((await call(T.sonam, "DELETE", tp(mine))).status === 403, "dev: can't delete tasks");

// ---- parent roll-up, no project auto-close
const proj = (await call(T.pema, "POST", `/workspaces/${ws}/projects`, { name: "Closure Test" })).data.project;
const pt = (await call(T.pema, "POST", `/workspaces/${ws}/projects/${proj.id}/tasks`, { title: "Parent", assigneeId: id.sonam })).data.task;
const ct = (await call(T.pema, "POST", `/workspaces/${ws}/projects/${proj.id}/tasks`, { title: "Child", assigneeId: id.ugyen, parentId: pt.id })).data.task;
await call(T.ugyen, "PATCH", `/workspaces/${ws}/projects/${proj.id}/tasks/${ct.id}`, { status: "done" });
const after = (await call(T.pema, "GET", `/workspaces/${ws}/projects/${proj.id}/tasks`)).data.tasks;
ok(after.find((t) => t.id === pt.id).status === "done", "parent completes when all sub-tasks are done");
const projAfter = (await call(T.pema, "GET", `/workspaces/${ws}/projects`)).data.projects.find((p) => p.id === proj.id);
ok(!projAfter.completedAt, "project is NOT closed automatically");
await call(T.pema, "PATCH", `/workspaces/${ws}/projects/${proj.id}/tasks/${ct.id}`, { status: "in_progress", reopenReason: "More work" });
ok((await call(T.pema, "GET", `/workspaces/${ws}/projects/${proj.id}/tasks`)).data.tasks.find((t) => t.id === pt.id).status === "in_progress", "reopening a sub-task reopens the parent");
ok((await call(T.pema, "DELETE", `/workspaces/${ws}/projects/${proj.id}`)).status === 204, "pm: delete own project");

// ---- admin role management
ok((await call(T.karma, "PATCH", `/workspaces/${ws}/members/${id.nima}/role`, { role: "lead" })).status === 400, "old 'lead' role rejected");
ok((await call(T.karma, "PATCH", `/workspaces/${ws}/members/${id.nima}/role`, { role: "ba" })).status === 200, "admin: set BA role");
await call(T.karma, "PATCH", `/workspaces/${ws}/members/${id.nima}/role`, { role: "member" });
ok((await call(T.pema, "PATCH", `/workspaces/${ws}/members/${id.nima}/role`, { role: "ba" })).status === 403, "pm: can't change roles");
ok((await call(T.pema, "POST", `/workspaces/${ws}/invite`, { email: "x@y.test" })).status === 403, "pm: can't invite (admin manages users)");
ok((await call(T.karma, "PATCH", `/workspaces/${ws}/projects/${P.damc.id}/lead`, { leadId: id.sangay })).status === 400, "exec can't be project PM");

// ---- super admin account creation goes into the one workspace
const created = await call(T.karma, "POST", "/superadmin/users", { name: "Test Person", email: `t${Date.now()}@yangkhor.test`, role: "member" });
ok(created.status === 201, "super admin: create account");
const after2 = (await call(T.karma, "GET", `/workspaces/${ws}/members`)).data.members;
ok(after2.some((m) => m.email === created.data.user.email), "new account joined the single workspace");

// ---- project team: how a BA gets a project
const pmHrms = `/workspaces/${ws}/projects/${P.hrms.id}`;
ok((await call(T.deki, "POST", `${pmHrms}/tasks`, { title: "x", assigneeId: id.tashi })).status === 403, "ba: not on HRMS yet");
ok((await call(T.kinley, "POST", `${pmHrms}/members`, { userId: id.sangay })).status === 400, "exec can't join a project team");
ok((await call(T.pema, "POST", `${pmHrms}/members`, { userId: id.deki })).status === 403, "pm can't staff someone else's project");
ok((await call(T.kinley, "POST", `${pmHrms}/members`, { userId: id.deki })).status === 201, "pm adds BA to her project");
ok((await call(T.deki, "POST", `${pmHrms}/tasks`, { title: "BA on HRMS", assigneeId: id.tashi })).status === 201, "ba can now plan HRMS work");

// ---- board order (drag and drop)
const orderPath = `/workspaces/${ws}/tasks/order`;
const boardTasks = (await call(T.pema, "GET", `/workspaces/${ws}/tasks`)).data.tasks;
const damcIds = boardTasks.filter((t) => t.projectId === P.damc.id && !t.parentId).map((t) => t.id).slice(0, 3);
const hrmsId = boardTasks.find((t) => t.projectId === P.hrms.id && !t.parentId).id;
const reordered = [...damcIds].reverse();
const ord = await call(T.pema, "PUT", orderPath, { ids: [...reordered, hrmsId] });
ok(ord.status === 200 && ord.data.updated === 3 && ord.data.skipped === 1, "pm: reorder own project, other PM's task skipped");
const pos = Object.fromEntries((await call(T.pema, "GET", `/workspaces/${ws}/tasks`)).data.tasks.map((t) => [t.id, t.boardPosition]));
ok(reordered.every((tid, i) => pos[tid] === i + 1) && pos[hrmsId] == null, "board positions saved in drop order");
ok((await call(T.sonam, "PUT", orderPath, { ids: damcIds })).status === 403, "developer: can't reorder the board");
ok((await call(T.sangay, "PUT", orderPath, { ids: damcIds })).status === 403, "executive: can't reorder the board");
ok((await call(T.dechen, "PUT", orderPath, { ids: damcIds })).status === 403, "accounts: can't reorder the board");
ok((await call(T.pema, "PUT", orderPath, { ids: ["nope"] })).status === 400, "reorder: rejects bad ids");
ok((await call(T.pema, "PUT", orderPath, { ids: [damcIds[0], damcIds[0]] })).status === 400, "reorder: rejects duplicates");

// ---- an assignee places their own card only while moving it
const own = (await call(T.sonam, "GET", `/workspaces/${ws}/tasks`)).data.tasks.find((t) => t.title === "Homepage design");
const ownPath = `/workspaces/${ws}/projects/${own.projectId}/tasks/${own.id}`;
await call(T.sonam, "PATCH", ownPath, { boardPosition: -50 });
ok((await call(T.sonam, "GET", `/workspaces/${ws}/tasks`)).data.tasks.find((t) => t.id === own.id).boardPosition !== -50, "developer: position alone is ignored");
const moved = await call(T.sonam, "PATCH", ownPath, { status: own.status === "blocked" ? "on_hold" : "blocked", boardPosition: 2.5 });
ok(moved.status === 200 && moved.data.task.boardPosition === 2.5, "developer: moving own card keeps its slot");
ok((await call(T.sonam, "PATCH", ownPath, { status: "todo", boardPosition: "top" })).status === 400, "position must be a number");

// ---- meetings (activity log + calendar) ----
const today = new Date().toISOString().slice(0, 10);
const mPath = `/workspaces/${ws}/meetings`;
const range = `?from=${today.slice(0, 8)}01&to=${today.slice(0, 8)}28`;
ok((await call(T.sangay, "GET", mPath + range)).status === 403, "executive: no meetings");
ok((await call(T.sangay, "PUT", `/workspaces/${ws}/activity-log/${today}`, { content: [] })).status === 403, "executive: no activity log");
const sonamMeeting = await call(T.sonam, "POST", mPath, { title: "Pairing on drag and drop", date: today, start: "13:00", end: "13:30", attendeeIds: [id.ugyen], projectId: P.damc.id });
ok(sonamMeeting.status === 201 && sonamMeeting.data.meeting.start === "13:00" && sonamMeeting.data.meeting.projectName === P.damc.name, "developer: adds a meeting");
const notes = (await call(T.ugyen, "GET", "/notifications")).data.notifications || [];
ok(notes.some((n) => n.type === "meeting" && n.message.includes("Pairing on drag and drop")), "attendee is notified");
const ugyenMine = (await call(T.ugyen, "GET", mPath + `?from=${today}&to=${today}&mine=1`)).data.meetings;
ok(ugyenMine.some((m) => m.id === sonamMeeting.data.meeting.id), "attendee sees it on their own calendar");
ok(!(await call(T.dechen, "GET", mPath + `?from=${today}&to=${today}&mine=1`)).data.meetings.some((m) => m.id === sonamMeeting.data.meeting.id), "non-attendee doesn't see it under mine");
ok((await call(T.dechen, "GET", mPath + `?from=${today}&to=${today}`)).data.meetings.some((m) => m.id === sonamMeeting.data.meeting.id), "team calendar shows everyone's");
const mUrl = `${mPath}/${sonamMeeting.data.meeting.id}`;
const body = { title: "Pairing", date: today, start: "13:00", end: "14:00" };
ok((await call(T.pema, "PUT", mUrl, body)).status === 403, "someone else can't change your meeting");
ok((await call(T.pema, "DELETE", mUrl)).status === 403, "someone else can't delete your meeting");
ok((await call(T.sonam, "PUT", mUrl, body)).data.meeting?.end === "14:00", "owner edits their meeting");
ok((await call(T.sonam, "POST", mPath, { ...body, end: "12:00" })).status === 400, "meeting must end after it starts");
ok((await call(T.sonam, "POST", mPath, { ...body, date: "2026-02-30" })).status === 400, "meeting needs a real date");
ok((await call(T.sonam, "POST", mPath, { ...body, attendeeIds: ["00000000-0000-0000-0000-000000000000"] })).status === 400, "attendees must be members");
ok((await call(T.sonam, "GET", mPath + "?from=2026-01-01&to=2028-01-01")).status === 400, "range is capped");
ok((await call(T.karma, "DELETE", mUrl)).status === 200, "admin can remove any meeting");
const work = await call(T.dechen, "PUT", `/workspaces/${ws}/activity-log/${today}`, { content: [{ type: "text", text: "Sent invoice to DSI", time: "10:00", status: "done" }] });
ok(work.status === 200, "accounts: writes their daily log");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
