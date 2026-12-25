# PM-Yangkhor: handoff for a new chat

Paste the prompt at the bottom into a new chat. Then read this file,
CLAUDE.md (conventions and decisions), and README.md (setup, deploy, staging).

## What it is

PM-Yangkhor is a project management system for Yangkhor Private Limited,
forked from PMDAMC. It has a Plane-style UI, uses the same stack as PMDAMC,
and is developed in `J:\PM-Yangkhor` on JC's Windows PC.

- **Backend**: Node + Express + Socket.IO + Postgres (raw SQL in
  `backend/src/db.js`, append-only `backend/db/schema.sql`). Runs on port 4100.
- **Frontend**: React + Vite. Layered modules in `frontend/src` (`lib/`, `components/`, `views/`, `Workspace.jsx`, `App.jsx`; see CLAUDE.md "Frontend structure"), styles in `plane.css`.
  Runs on port 5173 in dev. `VITE_API_URL` defaults to `http://localhost:4100`.
- **Database**: its own Supabase project, separate from PMDAMC's.
- **Production**: the Yangkhor VM (Ubuntu, reached over FortiClient VPN), with
  nginx and Let's Encrypt. The steps are in README §4 and staging is in §5.

## Done so far

- **Look and branding**:
  - Plane-style UI, using Lucide (Plane's icon set) but none of Plane's branding.
  - Yangkhor logo and favicon.
  - A public landing page with Log in / Sign up and no prices.
- **Work items**:
  - Work-item IDs (`HAW-7`).
  - Sub-tasks as real tasks (`parent_id`), one level deep.
  - "Add task" wording (was "Initiate Collab").
  - The team member card button says "Assign task".
- **Dashboard and reports**:
  - Dashboard statistics by role: My work, Workspace (admin and lead), and Platform (super admin).
  - Reports show only the essentials.
- **Organisation**: project folders in the sidebar, VS Code style, with drag and drop.
- **Polish**: a 3D spinning Yangkhor logo on full-screen loading screens.
- **Completion roll-up**:
  - When all sub-tasks are done, the parent task becomes done.
  - When all tasks are done, the project becomes complete.
  - Reopening a task, or adding a new open one, reverses it.
- **Code refinement**: about 3,600 lines of dead or legacy code removed, and the `one()`/`many()` query helpers added.
- **BRD v1.0 core release** (21 Dec 2026; full notes at the top of the README):
  - One workspace, behind `MULTI_WORKSPACE`.
  - BRD roles: Executive, Admin, PM, BA, Accounts and Delivery. PM/BA rights
    are per project.
  - Task workflow: To Do, In Progress, Blocked, On Hold, Completed. Assignees
    change status only. Reopening needs a reason and keeps the history.
    PM/BA are notified on completion. Projects no longer close automatically.
  - My Tasks view.
  - Payments page: Accounts edits amounts; PM/BA see status only, with
    amounts stripped by the server.
  - CEO/CTO Portfolio dashboard.
  - Project portfolio fields and a project team editor.
  - New demo seed with `--reset`.
  - `backend/test/brd-permissions.mjs` (`npm run test:permissions`): 114 role
    checks.
  - Board drag and drop (@dnd-kit): cards move between columns and reorder
    within one. Order is shared (`tasks.board_position`, saved by
    `PUT /workspaces/:id/tasks/order`, PM/BA of the project only). Assignees
    drag their own cards to change status; dragging out of Completed asks
    for a reopen reason; a parent with open sub-tasks can't drop into
    Completed. Keyboard: Space, arrows, Space. The column under a drag is
    picked by the pointer's x only (`boardCollision`), so cards never
    ping-pong between columns. An assignee moving their own card saves just
    that card's slot (`boardPosition` on the task PATCH, midway between its
    neighbours). Saves for one task run one after another (`enqueueSave`),
    each pending change carries a token so a late reply can't undo a newer
    move, and refetches wait while a card is being dragged. Without this a
    card moved twice on a slow network went back to the earlier column.
    No drag animation at all (no drop animation, no sliding, no card
    fade-in on the board): a dropped card is simply in its slot.
- **Activity Log and calendar** (22 Dec 2026):
  - New **Activity Log** page for everyone except the CEO/CTO: a week strip,
    then per day **Meetings** (title, start/end, where, project, attendees,
    notes; overlap warning) and **What I did** (one line per item, optional
    time and project, done / in progress, edit in place). Saves as you go,
    one request at a time.
  - Meetings live in their own `meetings` table (`/workspaces/:id/meetings`,
    `routes/meetings.routes.js`). Owners edit their own; an admin can tidy
    any. Attendees get a notification and see the meeting on their own
    calendar. Live via the `meetings:changed` socket event.
  - "What I did" is stored as text blocks in the existing `activity_logs`,
    so it shows up in the dashboard and team views that already read them.
  - **Calendar**: Team / My calendar switch (remembered per browser).
    Team shows everyone, or one member picked from a list. My calendar shows
    only your tasks and the meetings you hold or attend. Each day's agenda
    lists meetings and tasks in time order. The calendar now also works with
    no project selected.
- **Session management** (22 Dec 2026, BR-01): 5-minute access tokens in
  memory, a rotating httpOnly refresh cookie backed by a `sessions` table,
  sign-out after 15 idle minutes (warning a minute before, synced across
  tabs) and after 12 hours regardless, instant sign-out everywhere, a
  "Where you're signed in" list in Edit profile, a login throttle, and
  `npm run test:sessions` (35 checks). Details in CLAUDE.md. Everyone is
  signed out once when this is deployed (old 30-day tokens stop working).
- **Frontend split** (22 Dec 2026): the 525 KB `App.jsx` (Babel's 500 KB
  warning) is now ~50 modules, layered with no import cycles; every view
  is lazy-loaded and libraries are in cached vendor chunks. Startup
  download went from 298 KB to about 157 KB gzipped.

- **BRD v2.2: tenders and delivery lifecycle** (23 Dec 2026): new
  `procurement` role; Tenders screen (register, checklist with sub-items and
  owners, documents with versions and expiry, status gates with reasons,
  award → handover → project); Lifecycle screen for PM/BA/admin (UAT cycles
  and sign-off, findings, warranty, AMC terms and renewals, coverage
  gaps/overlaps, CSV registers); hourly reminders; CEO/CTO dashboard gains
  Tender pipeline and Delivery lifecycle. Tender money is need-to-know
  (`tender_finance` flag). `npm run test:tenders` (73 checks). Details in
  CLAUDE.md.

## Demo seed (local or staging only, never production)

Run `npm run seed` in `backend/`. It refuses to run when `NODE_ENV=production`.

`npm run seed -- --reset` replaces older demo data. All logins are `@yangkhor.test`.

| Login | Password | Role |
|---|---|---|
| karma | Admin@1234 | Admin + Super Admin |
| sangay (CEO), jigme (CTO) | Exec@1234 | Executive |
| pema, kinley | Manager@1234 | Project Manager |
| deki | Analyst@1234 | Business Analyst |
| dechen | Accounts@1234 | Accounts |
| yeshi | Procure@1234 | Procurement Officer |
| tshering (Lead Dev), sonam, ugyen (Devs), nima (QA), tashi (DevOps) | Member@1234 | Delivery |

## Open items

- Possibly rename the remaining "Collabs" labels on the dashboard to "Tasks"
  (offered, not answered yet).
- BRD v2.2 items not built yet:
  - requirements, defects and change requests (BR-05);
  - SLA support tickets and effort (BR-09), workload and report templates
    (BR-11), reusable document/CV library (BR-20), backup/restore (BR-10);
  - reminder days are env vars, not an admin screen; no alert yet for
    missing mandatory tender documents;
  - tender checklist items show under Tenders → "My tender work", not in
    My Tasks.
- BRD gaps to decide on:
  - project-scoped *read* access: every non-executive can still read every
    project's tasks;
  - the BRD §6.2 stakeholder decisions: BDM role, currency and tax treatment,
    progress and health definitions.
- Deferred ideas, not started: AI task analysis, budget tracking.
- Finish the production deploy on the Yangkhor VM (README §4).
- Commit and push the latest changes from `J:\PM-Yangkhor` to GitHub (SSH).
  `.env` stays out of git.
- Rotate the credentials that were shared in chats after go-live: VPN, VM,
  Supabase and DB passwords, and the AgentMail key.

## How JC likes to work

- Work like a senior developer: no over-engineering, nothing that looks
  machine-written, short comments only where the *why* isn't obvious.
- Keep replies concise, and always list which files and lines changed.
- Edit the files in `J:\PM-Yangkhor` directly. Keep CRLF line endings and the
  existing code style.
- Verify before handing over: build the frontend, run the app, and test the
  changed flow.

## Starter prompt for the new chat

> I'm continuing PM-Yangkhor, my project management system for Yangkhor
> Private Limited (a fork of PMDAMC). The code is in J:\PM-Yangkhor on my
> computer. Before doing anything, read HANDOFF.md, CLAUDE.md and README.md
> there. Work like a senior developer, keep replies concise, and tell me
> which files and lines you change. Next I want to: <your next task>
