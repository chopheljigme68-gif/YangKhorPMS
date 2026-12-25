import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Layers, ListTree, GanttChartSquare, BarChart3, FileText, Folder, Bell, Users, ShieldCheck,
  Zap, CalendarClock, ArrowRight, Menu, X, Circle, AlertCircle, SignalMedium, Kanban, List as ListIcon,
  CornerDownRight, Server, MapPin, Mail,
} from "lucide-react";

const ABOUT = {
  heading: "Built in Bhutan, for teams in Bhutan",
  paragraphs: [
    "Yangkhor Private Limited is a Bhutanese technology company. We run data centre and hosting services, and we build the software our clients use every day.",
    "PM-Yangkhor began as the tool we built to run our own projects. Clients, departments and partners now plan their work with it too.",
    "Your data stays on Yangkhor servers in Bhutan, behind our own VPN and backed up every day.",
  ],
  facts: [
    { icon: MapPin, label: "Thimphu, Bhutan" },
    { icon: Server, label: "Hosted in our own data centre" },
    { icon: ShieldCheck, label: "Daily backups, VPN-protected servers" },
  ],
};

const FEATURES = [
  { icon: Layers, title: "Tasks with IDs", text: "Every task gets a short ID like HAW-12, so the whole team can refer to the same piece of work in a meeting, a chat or a report." },
  { icon: ListTree, title: "Sub-tasks", text: "Break big work into smaller tasks. Each sub-task has its own assignee, date, comments and reminders." },
  { icon: Kanban, title: "Board, List, Calendar, Gantt", text: "See the same work four ways: a board for status, a list for detail, a calendar for dates and a Gantt chart for the timeline." },
  { icon: BarChart3, title: "Dashboards for every role", text: "Each person sees their own workload. Leads see the whole team. Administrators see every workspace at a glance." },
  { icon: Bell, title: "Reminders that stick", text: "Get reminders before a deadline. Overdue work that is rescheduled stays marked “Reminder from” its first date." },
  { icon: FileText, title: "Word reports in one click", text: "Download clean team and project reports for meetings and management, on your organisation's letterhead." },
  { icon: Folder, title: "Folders for projects", text: "Group projects into folders and drag them around, the way you organise files on your computer." },
  { icon: Zap, title: "Live for everyone", text: "When a task changes, everyone sees it at once. Nobody needs to refresh." },
];

const STEPS = [
  { n: "1", title: "Create your workspace", text: "Sign up and invite your team. Make people admins, leads or members." },
  { n: "2", title: "Add projects and tasks", text: "Set dates, assignees and sub-tasks, and file projects into folders." },
  { n: "3", title: "Track and report", text: "Follow progress on the dashboards and download a report when it's needed." },
];

/* ---------------------------- product preview ---------------------------- */

const Dot = ({ done }) => done
  ? <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="7" fill="var(--success)" /><path d="M5 8.2 7.1 10.2 11 6.2" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
  : <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="6.25" fill="none" stroke="var(--text-faint)" strokeWidth="1.5" /></svg>;

const Chip = ({ icon: Icon, children, danger }) => (
  <span className={`pmy-prop ${danger ? "danger urgent" : ""}`} style={{ height: 20, fontSize: 10.5 }}>
    {Icon && <Icon size={11} />}{children}
  </span>
);

const Face = ({ initials, color }) => (
  <span style={{ width: 18, height: 18, borderRadius: 99, background: color, color: "#12141c", fontSize: 8, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{initials}</span>
);

const SAMPLE = [
  { key: "WEB-7", title: "Design new homepage", due: "24 Dec", urgent: true, sub: "1/3", who: ["SY", "#f2a65a"] },
  { key: "WEB-9", title: "Write About Us copy", due: "20 Dec", parent: "WEB-7", who: ["PC", "#7aa2ff"] },
  { key: "DC-4", title: "Inspect UPS battery health", due: "18 Dec", who: ["UT", "#b392f0"] },
  { key: "DC-6", title: "Install second backup server", due: "16 Dec", late: true, who: ["TW", "#4fd1c5"] },
];
const DONE = [
  { key: "WEB-3", title: "Website hosting quotation", due: "6 Dec", who: ["DW", "#86d993"] },
  { key: "DC-2", title: "Rack and cable the server", due: "4 Dec", who: ["UT", "#b392f0"] },
];

const MockCard = ({ t, done }) => (
  <div className="pmy-card" style={{ cursor: "default", padding: "8px 9px", gap: 5 }}>
    <div className="pmy-card-top" style={{ minHeight: 16 }}>
      <span className="pmy-key" style={{ fontSize: 10.5 }}>{t.key}</span>
      {t.parent && <span className="pmy-parent"><CornerDownRight size={10} /> {t.parent}</span>}
      <span style={{ marginLeft: "auto" }}><Dot done={done} /></span>
    </div>
    <div className="pmy-card-title" style={{ fontSize: 12 }}>{t.title}</div>
    <div className="pmy-props">
      {t.urgent ? <Chip icon={AlertCircle} danger>Urgent</Chip> : <Chip icon={SignalMedium} />}
      <Chip icon={CalendarClock} danger={false}><span style={t.late ? { color: "var(--pri-high)" } : undefined}>{t.due}</span></Chip>
      {t.sub && <Chip icon={Layers}>{t.sub}</Chip>}
      <span style={{ marginLeft: "auto" }}><Face initials={t.who[0]} color={t.who[1]} /></span>
    </div>
  </div>
);

const BoardMock = () => (
  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
    {[["To do", SAMPLE, false], ["Completed", DONE, true]].map(([name, list, done]) => (
      <div key={name} className="pmy-col" style={{ minHeight: 0 }}>
        <div className="pmy-col-head" style={{ padding: "8px 8px 4px" }}>
          <Dot done={done} /><span className="pmy-col-title" style={{ fontSize: 12 }}>{name}</span><span className="pmy-count">{list.length}</span>
        </div>
        <div className="pmy-col-body" style={{ gap: 6, padding: "2px 6px 8px" }}>
          {list.map((t) => <MockCard key={t.key} t={t} done={done} />)}
        </div>
      </div>
    ))}
  </div>
);

const ListMock = () => (
  <div className="pmy-list" style={{ fontSize: 12 }}>
    {[["To do", SAMPLE, false], ["Completed", DONE, true]].map(([name, list, done]) => (
      <section key={name}>
        <div className="pmy-list-group" style={{ padding: "6px 10px", cursor: "default" }}>
          <Dot done={done} /><span className="pmy-col-title" style={{ fontSize: 12 }}>{name}</span><span className="pmy-count">{list.length}</span>
        </div>
        {list.map((t) => (
          <div key={t.key} className="pmy-row" style={{ minHeight: 34, cursor: "default", paddingLeft: t.parent ? 30 : 12 }}>
            <Dot done={done} />
            <span className="pmy-key" style={{ minWidth: 44, fontSize: 10.5 }}>{t.key}</span>
            <span className="pmy-row-title" style={{ fontSize: 12 }}>{t.parent && "↳ "}{t.title}</span>
            <span className="pmy-row-props">
              {t.urgent && <Chip icon={AlertCircle} danger>Urgent</Chip>}
              <Chip icon={CalendarClock}>{t.due}</Chip>
              <Face initials={t.who[0]} color={t.who[1]} />
            </span>
          </div>
        ))}
      </section>
    ))}
  </div>
);

const GanttMock = () => {
  const rows = [
    { name: "Website Redesign", start: 4, len: 60, pct: 0.35 },
    { name: "UPS & Cooling", start: 30, len: 40, pct: 0.6 },
    { name: "Backup Server Rollout", start: 12, len: 50, pct: 0.75, late: true },
    { name: "ISO 27001 Readiness", start: 0, len: 45, pct: 0.5, late: true },
  ];
  return (
    <div className="pmy-list" style={{ padding: "8px 0" }}>
      {rows.map((r) => (
        <div key={r.name} style={{ display: "grid", gridTemplateColumns: "150px 1fr", alignItems: "center", gap: 10, padding: "9px 12px", fontSize: 12 }}>
          <span className="pmy-ellipsis" style={{ fontWeight: 500 }}>{r.name}</span>
          <div style={{ position: "relative", height: 14 }}>
            <div style={{ position: "absolute", left: `${r.start}%`, width: `${r.len}%`, height: "100%", borderRadius: 4, background: "var(--success-soft)", border: "1px solid var(--success)" }}>
              <div style={{ width: `${r.pct * 100}%`, height: "100%", background: "var(--success)", borderRadius: 3 }} />
            </div>
            {r.late && <div style={{ position: "absolute", left: `${r.start + r.len}%`, width: "10%", height: "100%", borderRadius: 4, background: "repeating-linear-gradient(135deg, var(--pri-high) 0 4px, transparent 4px 8px)", opacity: 0.7 }} />}
            {/* today */}
            <div style={{ position: "absolute", left: "58%", top: -9, bottom: -9, borderLeft: "2px solid var(--pri-high)" }} />
          </div>
        </div>
      ))}
    </div>
  );
};

const DashMock = () => (
  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 8 }}>
      {[["Open", "20"], ["Overdue", "8"], ["Done this month", "16"], ["On time", "84%"]].map(([l, v], i) => (
        <div key={l} className="pmy-stat" style={{ padding: "8px 10px" }}>
          <div className="pmy-stat-label" style={{ fontSize: 10.5 }}>{l}</div>
          <div className="pmy-stat-value" style={{ fontSize: 18, color: i === 1 ? "var(--pri-high)" : undefined }}>{v}</div>
        </div>
      ))}
    </div>
    <div className="pmy-chart-card" style={{ padding: 10 }}>
      <div className="pmy-chart-title" style={{ fontSize: 12 }}>Completed per week</div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 90, marginTop: 8 }}>
        {[3, 5, 2, 6, 4, 7, 5, 8].map((h, i) => (
          <div key={i} style={{ flex: 1, height: `${h * 11}px`, background: "var(--chart-done, var(--success))", borderRadius: "4px 4px 0 0" }} />
        ))}
      </div>
    </div>
  </div>
);

const TABS = [
  { id: "board", label: "Board", icon: Kanban, view: BoardMock, blurb: "Drag tasks along as work moves. Urgent and overdue work stands out." },
  { id: "list", label: "List", icon: ListIcon, view: ListMock, blurb: "Every task on one dense line, with sub-tasks shown under their parent." },
  { id: "gantt", label: "Gantt", icon: GanttChartSquare, view: GanttMock, blurb: "Every project on one timeline, with late work hatched in red." },
  { id: "dashboard", label: "Dashboards", icon: BarChart3, view: DashMock, blurb: "Workload, progress and trends, with a separate view for each role." },
];

const ProductPreview = () => {
  const [tab, setTab] = useState("board");
  const active = TABS.find((t) => t.id === tab);
  const View = active.view;
  return (
    <div>
      <div className="pmy-landing-frame">
        <div className="pmy-landing-window">
          {/* window chrome */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderBottom: "1px solid var(--line)", background: "var(--panel)" }}>
            <img src="/logo.png" alt="" style={{ width: 18, height: 18 }} />
            <span style={{ fontSize: 12, fontWeight: 600 }}>Yangkhor Private Ltd</span>
            <span style={{ fontSize: 11, color: "var(--text-faint)", marginLeft: 6 }}>Projects › Website Redesign › {active.label}</span>
            <span className="pmy-landing-search">Search…</span>
          </div>
          <div style={{ display: "flex", minHeight: 330 }}>
            <aside className="pmy-landing-side">
              {["Dashboard", "Board", "Files", "Milestones", "Gantt Chart", "Team"].map((n, i) => (
                <div key={n} className={`pmy-landing-nav ${(i === 1 && (tab === "board" || tab === "list")) || (i === 0 && tab === "dashboard") || (i === 4 && tab === "gantt") ? "on" : ""}`}>{n}</div>
              ))}
              <div style={{ fontSize: 10.5, color: "var(--text-faint)", padding: "10px 8px 4px" }}>Projects</div>
              <div className="pmy-landing-nav"><Folder size={11} /> Client Work</div>
              <div className="pmy-landing-nav" style={{ paddingLeft: 22 }}>• DAMC VM Hosting</div>
              <div className="pmy-landing-nav"><Folder size={11} /> Internal</div>
            </aside>
            <div style={{ flex: 1, padding: 12, minWidth: 0, background: "var(--panel)" }}><View /></div>
          </div>
        </div>
      </div>
      <div className="pmy-landing-tabs" role="tablist" aria-label="Product views">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
            <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 15 }}><t.icon size={16} /> {t.label}</span>
            <span style={{ fontSize: 13, color: "var(--text-dim)", lineHeight: 1.5 }}>{t.blurb}</span>
          </button>
        ))}
      </div>
    </div>
  );
};

/* --------------------------------- page --------------------------------- */

export default function Landing() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => { document.title = "PM-Yangkhor — project management by Yangkhor"; }, []);

  const links = [["Product", "#product"], ["Features", "#features"], ["How it works", "#how"], ["About us", "#about"]];

  return (
    <div className="pmy-landing">
      {/* ------------------------------ nav ------------------------------ */}
      <header className={`pmy-landing-nav-bar ${scrolled ? "scrolled" : ""}`}>
        <div className="pmy-landing-container" style={{ display: "flex", alignItems: "center", gap: 28, height: 64 }}>
          <a href="#top" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "var(--text)" }}>
            <img src="/logo.png" alt="Yangkhor" style={{ width: 34, height: 34 }} />
            <span style={{ fontWeight: 700, fontSize: 17, letterSpacing: "-0.02em" }}>PM-Yangkhor</span>
          </a>
          <nav className="pmy-landing-links" aria-label="Sections">
            {links.map(([label, href]) => <a key={href} href={href}>{label}</a>)}
          </nav>
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
            <Link to="/login" className="pmy-landing-login">Log in</Link>
            <Link to="/register" className="pmy-landing-btn dark">Sign up</Link>
            <button className="pmy-landing-burger" onClick={() => setMenuOpen((o) => !o)} aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen}>
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {menuOpen && (
          <div className="pmy-landing-mobile-menu">
            {links.map(([label, href]) => <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>)}
            <Link to="/login" onClick={() => setMenuOpen(false)}>Log in</Link>
          </div>
        )}
      </header>

      <main id="top">
        {/* ------------------------------ hero ------------------------------ */}
        <section className="pmy-landing-container" style={{ textAlign: "center", padding: "88px 0 40px" }}>
          <div className="pmy-landing-eyebrow">Project management by Yang Khor</div>
          <h1 className="pmy-landing-h1">Plan, track and deliver<br />every project, together.</h1>
          <p className="pmy-landing-lead">
            PM-Yang Khor brings your tasks, sub-tasks, deadlines, reports and team into one place.
            It's simple enough for everyone to use, and detailed enough to show leaders where the work really stands.
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap", marginTop: 28 }}>
            <Link to="/register" className="pmy-landing-btn dark lg">Get started <ArrowRight size={16} /></Link>
            <Link to="/login" className="pmy-landing-btn lg">Log in to your workspace</Link>
          </div>
          <div style={{ marginTop: 18, fontSize: 13, color: "var(--text-faint)" }}>Hosted in Bhutan · Works on desktop and mobile</div>
        </section>

        {/* ---------------------------- product ---------------------------- */}
        <section id="product" className="pmy-landing-container" style={{ paddingBottom: 72 }}>
          <ProductPreview />
        </section>

        {/* ---------------------------- features ---------------------------- */}
        <section id="features" className="pmy-landing-band">
          <div className="pmy-landing-container" style={{ padding: "84px 0" }}>
            <div className="pmy-landing-eyebrow">Features</div>
            <h2 className="pmy-landing-h2">Everything a team needs to get work done</h2>
            <p className="pmy-landing-sub">Everything you need to plan and follow the work, with nothing extra to learn.</p>
            <div className="pmy-landing-grid">
              {FEATURES.map((f) => (
                <div key={f.title} className="pmy-landing-card">
                  <span className="pmy-landing-icon"><f.icon size={18} /></span>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* -------------------------- how it works -------------------------- */}
        <section id="how" className="pmy-landing-container" style={{ padding: "84px 0" }}>
          <div className="pmy-landing-eyebrow">How it works</div>
          <h2 className="pmy-landing-h2">Up and running in an afternoon</h2>
          <div className="pmy-landing-steps">
            {STEPS.map((s) => (
              <div key={s.n} className="pmy-landing-step">
                <span className="pmy-landing-step-n">{s.n}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            ))}
          </div>
          <div className="pmy-landing-roles">
            {[
              [Users, "Members", "See their own work and reminders, update tasks and add comments."],
              [ShieldCheck, "Leads and admins", "Assign work, organise projects into folders, and download reports."],
              [BarChart3, "Super admin", "Oversee every workspace, every account and the platform statistics."],
            ].map(([Icon, t, d]) => (
              <div key={t} style={{ display: "flex", gap: 12 }}>
                <span className="pmy-landing-icon sm"><Icon size={15} /></span>
                <div><div style={{ fontWeight: 600, fontSize: 14 }}>{t}</div><div style={{ fontSize: 13.5, color: "var(--text-dim)", lineHeight: 1.55 }}>{d}</div></div>
              </div>
            ))}
          </div>
        </section>

        {/* ----------------------------- about ----------------------------- */}
        <section id="about" className="pmy-landing-band">
          <div className="pmy-landing-container pmy-landing-about" style={{ padding: "84px 0" }}>
            <div>
              <div className="pmy-landing-eyebrow">About us</div>
              <h2 className="pmy-landing-h2" style={{ textAlign: "left", margin: "8px 0 18px" }}>{ABOUT.heading}</h2>
              {ABOUT.paragraphs.map((p) => <p key={p} className="pmy-landing-about-p">{p}</p>)}
              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 22 }}>
                {ABOUT.facts.map((f) => (
                  <div key={f.label} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14 }}>
                    <span className="pmy-landing-icon sm"><f.icon size={15} /></span>{f.label}
                  </div>
                ))}
              </div>
            </div>
            <div className="pmy-landing-about-logo">
              <img src="/logo.png" alt="Yangkhor Private Limited" />
            </div>
          </div>
        </section>

        {/* ------------------------------ CTA ------------------------------ */}
        <section className="pmy-landing-container" style={{ padding: "84px 0" }}>
          <div className="pmy-landing-cta">
            <h2>Bring your team's work into one place</h2>
            <p>Create an account in a minute, or sign in to the workspace you've been invited to.</p>
            <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
              <Link to="/register" className="pmy-landing-btn light lg">Sign up <ArrowRight size={16} /></Link>
              <Link to="/login" className="pmy-landing-btn ghost-light lg">Log in</Link>
            </div>
          </div>
        </section>
      </main>

      {/* ----------------------------- footer ----------------------------- */}
      <footer className="pmy-landing-footer">
        <div className="pmy-landing-container pmy-landing-footer-grid">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <img src="/logo.png" alt="" style={{ width: 30, height: 30 }} />
              <span style={{ fontWeight: 700 }}>PM-Yangkhor</span>
            </div>
            <p style={{ fontSize: 13, color: "var(--text-dim)", maxWidth: 280, lineHeight: 1.6, marginTop: 10 }}>
              Project management by Yang Khor Private Limited, Thimphu, Bhutan.
            </p>
          </div>
          <div>
            <h4>Product</h4>
            <a href="#product">Overview</a><a href="#features">Features</a><a href="#how">How it works</a>
          </div>
          <div>
            <h4>Company</h4>
            <a href="#about">About us</a>
            <span style={{ display: "flex", alignItems: "center", gap: 6 }}><Mail size={13} /> Contact your administrator</span>
          </div>
          <div>
            <h4>Account</h4>
            <Link to="/login">Log in</Link><Link to="/register">Sign up</Link><Link to="/forgot-password">Forgot password</Link>
          </div>
        </div>
        <div className="pmy-landing-container" style={{ borderTop: "1px solid var(--line)", padding: "18px 0", fontSize: 12.5, color: "var(--text-faint)", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <span>© {new Date().getFullYear()} Yangkhor Private Limited. All rights reserved.</span>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}><Circle size={8} fill="var(--success)" color="var(--success)" /> Hosted in Bhutan</span>
        </div>
      </footer>
    </div>
  );
}
