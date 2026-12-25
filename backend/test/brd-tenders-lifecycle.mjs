// BRD v2.2: tenders (§7) and the delivery lifecycle register (§8).
// Needs the API running against a freshly seeded local database
// (npm run seed -- --reset). Never run against production.
const BASE = process.env.API_URL || "http://localhost:4100/api";
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log("FAIL:", msg); } };

async function call(token, method, path, body) {
  const res = await fetch(BASE + path, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get("content-type") || "";
  return { status: res.status, data: type.includes("json") ? await res.json() : await res.text() };
}
const login = async (who, pw) => (await call(null, "POST", "/auth/login", { email: `${who}@yangkhor.test`, password: pw })).data.token;
const T = {
  karma: await login("karma", "Admin@1234"), sangay: await login("sangay", "Exec@1234"), pema: await login("pema", "Manager@1234"),
  kinley: await login("kinley", "Manager@1234"), deki: await login("deki", "Analyst@1234"), sonam: await login("sonam", "Member@1234"),
  dechen: await login("dechen", "Accounts@1234"), yeshi: await login("yeshi", "Procure@1234"),
};
const ws = (await call(T.karma, "GET", "/workspaces")).data.workspaces[0].id;
const members = (await call(T.karma, "GET", `/workspaces/${ws}/members`)).data.members;
const id = Object.fromEntries(members.map((m) => [m.email.split("@")[0], m.id]));
const tp = `/workspaces/${ws}/tenders`;
const byCode = async (token, code) => (await call(token, "GET", tp)).data.tenders.find((t) => t.code === code);

// ---- access
ok((await call(T.sangay, "GET", tp)).status === 403, "CEO: no tender screens (dashboard only)");
ok((await call(T.sonam, "POST", tp, { title: "x" })).status === 403, "developer can't register a tender");
const created = await call(T.yeshi, "POST", tp, { title: "Hospital Queue System", clientAgency: "JDWNRH", tenderType: "development", closingAt: new Date(Date.now() + 20 * 864e5).toISOString() });
ok(created.status === 201 && /^TND-\d{4}-007$/.test(created.data.tender.code), `procurement registers a tender with the next ID (${created.data.tender?.code})`);
ok((await call(T.yeshi, "POST", tp, { title: "" })).status === 400, "a tender needs a title");
ok((await call(T.sonam, "GET", tp)).data.tenders.length === 0, "a developer with no tender work sees no tenders");

// ---- finance restriction (§7.1)
ok((await byCode(T.yeshi, "TND-2026-001")).estimatedValue === null, "procurement without a grant doesn't see amounts");
ok((await byCode(T.karma, "TND-2026-001")).estimatedValue === null, "admin has no implicit finance access");
ok((await byCode(T.dechen, "TND-2026-001")).estimatedValue === 4500000, "accounts sees amounts");
const egp = await byCode(T.yeshi, "TND-2026-001");
ok((await call(T.yeshi, "PATCH", `${tp}/${egp.id}`, { quotedAmount: 4400000 })).status === 400, "can't set amounts without finance access");
ok((await call(T.yeshi, "PUT", `${tp}/finance-access/${id.yeshi}`, { allowed: true })).status === 403, "only an admin grants finance access");
ok((await call(T.karma, "PUT", `${tp}/finance-access/${id.yeshi}`, { allowed: true })).status === 200, "admin grants finance access");
ok((await byCode(T.yeshi, "TND-2026-001")).estimatedValue === 4500000, "...after which procurement sees amounts");
ok((await call(T.yeshi, "PATCH", `${tp}/${egp.id}`, { quotedAmount: 4400000 })).status === 200, "...and can record the quote");
const csvFin = (await call(T.yeshi, "GET", `${tp}/export.csv`)).data;
await call(T.karma, "PUT", `${tp}/finance-access/${id.yeshi}`, { allowed: false });
const csvNoFin = (await call(T.yeshi, "GET", `${tp}/export.csv`)).data;
ok(csvFin.includes("Quoted amount") && !csvNoFin.includes("Quoted amount"), "register export includes amounts only with finance access");
ok((await call(T.deki, "GET", `${tp}/export.csv`)).status === 403, "only procurement exports the register");

// ---- preparation progress (§7.3)
let detail = (await call(T.yeshi, "GET", `${tp}/${egp.id}`)).data;
ok(detail.tender.progress.percent === 43 && detail.tender.progress.total === 7, `progress counts mandatory applicable leaves only (${detail.tender.progress.done}/${detail.tender.progress.total} = ${detail.tender.progress.percent}%)`);
const fresh = (await call(T.yeshi, "GET", `${tp}/${created.data.tender.id}`)).data.tender;
ok(fresh.progress.percent === null, "no mandatory items: Not configured, not 100%");
ok((await call(T.yeshi, "PATCH", `${tp}/${egp.id}`, { status: "ready" })).status === 400, "can't mark Ready with mandatory items open");
ok((await call(T.yeshi, "PATCH", `${tp}/${egp.id}`, { status: "submitted" })).status === 400, "can't mark Submitted without evidence and time");
ok((await call(T.yeshi, "PATCH", `${tp}/${egp.id}`, { status: "cancelled" })).status === 400, "closing outcomes need a reason");

// ---- deadline revision keeps the original (§7.2)
const newClose = new Date(Date.now() + 9 * 864e5).toISOString();
ok((await call(T.yeshi, "PATCH", `${tp}/${egp.id}`, { closingAt: newClose })).status === 400, "changing the deadline needs a reason");
const moved = await call(T.yeshi, "PATCH", `${tp}/${egp.id}`, { closingAt: newClose, deadlineReason: "Addendum No. 3" });
ok(moved.status === 200 && moved.data.tender.originalClosingAt !== moved.data.tender.closingAt, "deadline revised, original kept");
detail = (await call(T.yeshi, "GET", `${tp}/${egp.id}`)).data;
ok(detail.events.some((e) => e.kind === "deadline" && e.message.includes("Addendum No. 3")), "...and the revision is in the history with its reason");

// ---- contributors (§7.3)
const dekiList = (await call(T.deki, "GET", tp)).data;
ok(dekiList.tenders.some((t) => t.code === "TND-2026-001") && !dekiList.canManage, "a contributor sees the tenders she works on, read-only");
const dekiDetail = (await call(T.deki, "GET", `${tp}/${egp.id}`)).data;
const compliance = dekiDetail.items.find((i) => i.title === "Compliance matrix");
const costing = dekiDetail.items.find((i) => i.title === "Costing and financial proposal");
ok(costing.restricted === true && dekiDetail.documents.every((d) => !d.financial), "financial items and documents are hidden from non-finance contributors");
ok((await call(T.deki, "PATCH", `${tp}/${egp.id}/items/${compliance.id}`, { title: "renamed" })).status === 403, "an owner can't restructure her item");
ok((await call(T.deki, "PATCH", `${tp}/${egp.id}/items/${costing.id}`, { status: "done" })).status === 403, "...or touch someone else's");
const done = await call(T.deki, "PATCH", `${tp}/${egp.id}/items/${compliance.id}`, { status: "done", evidence: "Compliance-matrix-v2.xlsx" });
ok(done.status === 200 && done.data.item.completedAt, "the owner completes her item with evidence");
const yeshiNotes = (await call(T.yeshi, "GET", "/notifications")).data.notifications || [];
ok(yeshiNotes.some((n) => n.message.includes("Compliance matrix") && n.message.includes("completed")), "procurement is notified when assigned work is completed");
ok((await call(T.yeshi, "GET", `${tp}/${egp.id}`)).data.tender.progress.percent === 57, "progress recalculates (4/7 = 57%)");
await call(T.yeshi, "PATCH", `${tp}/${egp.id}/items/${compliance.id}`, { status: "in_progress", remarks: "Missing clause 4.2" });
const dekiNotes = (await call(T.deki, "GET", "/notifications")).data.notifications || [];
ok(dekiNotes.some((n) => n.message.includes("reopened")), "reopening notifies the owner");
ok((await call(T.deki, "GET", `${tp}/my-items`)).data.items.some((i) => i.title === "Compliance matrix"), "contributors see their open items in one list");
ok((await call(T.yeshi, "POST", `${tp}/${egp.id}/items`, { title: "CEO sign-off", ownerId: id.sangay })).status === 400, "CEO/CTO can't be given checklist work");
ok((await call(T.yeshi, "PATCH", `${tp}/${egp.id}/items/${compliance.id}`, { notApplicable: true })).status === 400, "not applicable needs a reason");

// ---- award -> project (§7.5)
const award = await byCode(T.yeshi, "TND-2026-003");
ok(award.status === "awarded" && award.handoverTo === id.kinley && !award.projectId, "awarded tender handed over to Kinley");
ok((await call(T.pema, "POST", `${tp}/${award.id}/convert`, {})).status === 403, "another PM can't create its project");
ok((await call(T.kinley, "GET", tp)).data.tenders.some((t) => t.id === award.id), "the PM it was handed to can see it");
const conv = await call(T.kinley, "POST", `${tp}/${award.id}/convert`, { startDate: "2027-01-05" });
ok(conv.status === 201 && conv.data.tender.projectId === conv.data.project.id, "the PM creates the project, linked to the tender");
const again = await Promise.all([call(T.kinley, "POST", `${tp}/${award.id}/convert`, {}), call(T.karma, "POST", `${tp}/${award.id}/convert`, {})]);
ok(again.every((r) => r.status === 409), "a second conversion is refused, even two at once");
ok((await call(T.yeshi, "PATCH", `${tp}/${award.id}`, { status: "unsuccessful", outcomeReason: "x", resultOn: "2026-12-01" })).status === 400, "a converted tender stays Awarded");
const projects = (await call(T.kinley, "GET", `/workspaces/${ws}/projects`)).data.projects;
const proj = projects.find((p) => p.id === conv.data.project.id);
ok(proj && proj.clientName === "Tourism Council of Bhutan" && proj.leadId === id.kinley && proj.projectType === "amc", "project carries client, type and PM from the tender");
const submittedT = await byCode(T.yeshi, "TND-2026-002");
ok((await call(T.yeshi, "POST", `${tp}/${submittedT.id}/handover`, { handoverTo: id.kinley })).status === 400, "only awarded tenders are handed over");
ok((await call(T.yeshi, "POST", `${tp}/${award.id}/handover`, { handoverTo: id.kinley })).status === 409, "no new handover once the project exists");

// ---- executive tender stats (§7.4)
const exT = (await call(T.sangay, "GET", `/workspaces/${ws}/executive/tenders`)).data;
ok(exT.winRate === 50 && exT.byStatus.awarded === 1 && exT.byStatus.unsuccessful === 1, `win rate = awarded / (awarded + unsuccessful) (${exT.winRate}%)`);
ok(exT.awardedValue === 1380000 && Array.isArray(exT.upcoming), "awarded value and upcoming submissions for CEO/CTO");
ok((await call(T.pema, "GET", `/workspaces/${ws}/executive/tenders`)).status === 403, "tender stats are executive-only");

// ---- lifecycle register (§8)
const lp = `/workspaces/${ws}/lifecycle`;
const P = Object.fromEntries(projects.map((p) => [p.name, p.id]));
const rows = (await call(T.deki, "GET", lp)).data.rows;
const qr = rows.find((r) => r.projectName === "Dynamic QR Certificates");
const hrms = (await call(T.kinley, "GET", lp)).data.rows.find((r) => r.projectName === "HRMS Annual Maintenance 2026");
const o2cs = rows.find((r) => r.projectName === "Online Complaints System (O2CS)");
ok(qr.uat.status === "signed_off" && qr.warranty.status === "active", "QR: UAT signed off, warranty active (from confirmed dates)");
ok(o2cs.warranty.status === "pending_commencement" && o2cs.uat.status === "awaiting_signoff" && o2cs.uat.overdue === 1, "O2CS: warranty pending (no trigger yet), sign-off pending and overdue");
ok(hrms.warranty.status === "expired" && hrms.amc.status === "expiring_soon" && hrms.attention.includes("Renewal due"), "HRMS: warranty expired, AMC expiring soon, renewal due");
ok(!rows.some((r) => r.projectName === "HRMS Annual Maintenance 2026"), "a BA sees only her own projects");
ok((await call(T.sonam, "GET", lp)).data.rows.length === 0, "developers maintain no lifecycle records");
ok((await call(T.sonam, "GET", `${lp}/projects/${P["DAMC Collaboration Dashboard"]}`)).status === 403, "...and can't open them");
ok((await call(T.sangay, "GET", lp)).status === 403, "CEO uses the dashboard summary, not the register");

const cyc = await call(T.deki, "POST", `${lp}/projects/${P["DAMC Collaboration Dashboard"]}/uat`, { name: "Release 3", plannedStart: "2027-02-01", plannedEnd: "2027-02-10", casesPlanned: 10 });
ok(cyc.status === 201 && cyc.data.cycle.status === "not_scheduled", "BA adds a UAT cycle");
const cu = `${lp}/uat/${cyc.data.cycle.id}`;
ok((await call(T.deki, "PATCH", cu, { plannedStart: "2027-01-30", plannedEnd: "2027-01-28" })).status === 400, "end before start refused");
ok((await call(T.deki, "PATCH", cu, { plannedEnd: "2027-02-14" })).status === 400, "changing planned dates needs a reason");
ok((await call(T.deki, "PATCH", cu, { plannedEnd: "2027-02-14", changeReason: "Client asked for an extra week" })).status === 200, "...given a reason it's saved");
ok((await call(T.deki, "PATCH", cu, { casesExecuted: 12 })).status === 400, "executed can't exceed planned");
const exec = await call(T.deki, "PATCH", cu, { casesExecuted: 8, casesPassed: 7, casesFailed: 1 });
ok(exec.data.cycle.progress === 80, "execution progress = executed / planned (80%)");
ok((await call(T.deki, "PATCH", cu, { status: "signed_off" })).status === 400, "a finished test isn't sign-off: evidence required");
ok((await call(T.deki, "PATCH", cu, { status: "signed_off", signoffDate: "2027-02-15", signoffBy: "Client PD", signoffEvidence: "Letter 12/2027" })).status === 200, "signed off with date, signatory and document");
ok((await call(T.deki, "PATCH", cu, { status: "deferred" })).status === 400, "deferring needs a reason");
const finding = await call(T.deki, "POST", `${cu}/findings`, { title: "Typo on receipt", severity: "low", ownerId: id.sonam });
ok(finding.status === 201 && ((await call(T.sonam, "GET", "/notifications")).data.notifications || []).some((n) => n.message.includes("Typo on receipt")), "finding owner is notified");

const qrDetail = (await call(T.kinley, "GET", `${lp}/projects/${P["Dynamic QR Certificates"]}`)).data;
const w = qrDetail.warranties[0];
ok((await call(T.kinley, "PATCH", `${lp}/warranties/${w.id}`, { confirmedEnd: "2028-01-31" })).status === 400, "changing a confirmed warranty date needs a reason");
const ext = await call(T.kinley, "PATCH", `${lp}/warranties/${w.id}`, { confirmedEnd: "2028-01-31", changeReason: "Extension letter MoESD/ICT/2027/03" });
ok(ext.status === 200 && (await call(T.kinley, "GET", `${lp}/projects/${P["Dynamic QR Certificates"]}`)).data.events.some((e) => e.reason.includes("Extension letter")), "extension recorded with its reason");
ok(qrDetail.suggestedAmcStart && qrDetail.amc[0].status === "not_initiated", "AMC start is only suggested after warranty; the term isn't activated");
ok((await call(T.kinley, "PATCH", `${lp}/warranties/${w.id}`, { applicable: false })).status === 400, "not applicable needs a reason");

const hrmsDetail = (await call(T.kinley, "GET", `${lp}/projects/${P["HRMS Annual Maintenance 2026"]}`)).data;
const term = hrmsDetail.amc[0];
const ren = await call(T.kinley, "POST", `${lp}/amc/${term.id}/renew`);
ok(ren.status === 201 && ren.data.record.approvalStatus === "proposal_pending" && ren.data.record.previousTermId === term.id && !ren.data.record.confirmedStart, "renewal starts a new proposed term, not active coverage");
ok((await call(T.kinley, "POST", `${lp}/amc/${term.id}/renew`)).status === 409, "a term is renewed once");
ok((await call(T.kinley, "DELETE", `${lp}/amc/${term.id}`)).status === 409, "a term with confirmed dates is evidence: PM can't delete it");
const uatCsv = (await call(T.kinley, "GET", `${lp}/export.csv?register=uat`)).data;
ok(uatCsv.includes("Certificate issuance") && !/amount|BTN|Nu\./i.test(uatCsv), "UAT register exports without amounts");

const exL = (await call(T.sangay, "GET", `/workspaces/${ws}/executive/lifecycle`)).data;
ok(exL.uat.signedOff >= 1 && exL.warranty.expired >= 1 && exL.amc.expiring_soon >= 1 && exL.exceptions.length > 0, "CEO/CTO see lifecycle counts and exceptions");
ok((await call(T.sangay, "POST", `${lp}/projects/${P["DAMC Collaboration Dashboard"]}/uat`, { name: "x" })).status === 403, "CEO/CTO can't edit lifecycle records");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
