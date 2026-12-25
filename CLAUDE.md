# PM-Yangkhor — Project Context for Claude Code

Read this fully before making changes. It captures decisions and conventions
that aren't obvious from the code alone.

## PM-Yangkhor additions (read first)

- **Look**: Plane-style. `frontend/src/plane.css` restyles the existing
  `tfh-*` classes and adds `pmy-*` ones. It uses theme tokens only, and the
  tokens live in `styles.css`. Tailwind is installed with **preflight off**
  (see tailwind.config.js). Use it for new components, and don't turn
  preflight on: it would restyle every existing control.
- **Work-item IDs** (`HAW-7`): `projects.identifier` + `projects.task_seq`,
  with `tasks.sequence_id` assigned by the `trg_tasks_sequence` trigger on
  insert or when a task moves project. Don't number tasks in application code.
- **Sub-tasks** = tasks with `tasks.parent_id`, one level deep, and never
  repeating. A sub-task always lives in its parent's project: moving the parent
  calls `moveChildrenToProject`, and the delete cascades. The rules are in
  `tasks.routes.js` POST/PATCH. The old `subtasks` checklist tables stay in
  the schema (it is append-only) but no code reads or writes them.
- **Statistics**: `StatisticsSection` in `views/dashboard/statistics.jsx`, with tabs by role (My work /
  Workspace for admin and lead / Platform for Super Admin). Platform data
  comes from `GET /api/superadmin/stats`. The series colours (`--chart-done`,
  `--chart-open`, `--chart-overdue`) were checked for colour-blind
  separation in that order. Keep red away from green.
- **Reports** print only the essentials, through `activityRegister` in
  teamReportDocx.js. `reportData.js` loads only what the reports print.
- **Mobile**: the sidebar's `position: fixed` on phones is `!important` in
  plane.css. The inline sticky position otherwise wins and pushes every page
  sideways.
- **Project folders**: `project_folders` (nested via `parent_id`) +
  `projects.folder_id`. API in `routes/projectFolders.routes.js`, managers
  only. `/assign` must stay declared before `/:id`. Deleting a folder moves
  its contents up a level in one transaction, and never deletes projects.
  The sidebar tree is `renderLevel` in `ProjectsSidebarList`. A folder id
  that no longer exists is treated as top level, so nothing can disappear
  from the sidebar.
- **Landing page**: `pages/Landing.jsx`, lazy-loaded, only for signed-out
  visitors (routing is in `App()`). Its styles are the `.pmy-landing-*`
  classes in plane.css. The product preview is HTML that reuses the
  `pmy-card`/`pmy-prop` classes. Keep it free of pricing and of any other
  product's name or logo.
- **Code style**: short comments only, and only where the *why* isn't
  obvious; the longer rationale lives in this file. Query helpers in db.js:
  `one(sql, params)` returns a row or null, `many(sql, params)` returns rows.
- Ports: the backend runs on 4100 (PMDAMC uses 4000). The database is a
  separate Supabase project.
- **Completion roll-up**: `rollUpParent` in db.js, called from tasks.routes.js
  when a task's done-ness changes, on create and on delete. All sub-tasks
  done → parent done; a sub-task reopened or added → parent back to
  In Progress. Each roll-up writes a history row. Only the triggering change
  can reopen (`open`), so a manual "done" survives unrelated edits. **Projects
  are never closed automatically**: BRD A.1 makes closure a separate decision.
  This replaced the earlier project roll-up, so don't bring it back. The task
  dialog's Save sends `status` only if it was changed in the dialog
  (`originalStatus`); keep it that way or Save undoes the roll-up.
- **Single workspace**: `MULTI_WORKSPACE` (backend `utils/features.js`) and
  `VITE_MULTI_WORKSPACE` (frontend `features.js`), both false by default.
  When off: `POST /workspaces` is 403, the switcher and "Platform" stats are
  hidden, Super Admin shows accounts only, `POST /superadmin/users` defaults
  to the one workspace, and `create-superadmin` creates "Yangkhor" on an empty
  database. Keep multi-workspace code paths working behind the flag rather
  than deleting them.
- **Roles (BRD v1.0 §3)**: `workspace_members.role` is one of `admin`,
  `executive`, `pm`, `ba`, `accounts`, `member`. One definition per side:
  `backend/src/utils/roles.js` and `frontend/src/roles.js`, so keep them in
  step. The designation (`title`) says Lead Developer / Developer / QA /
  DevOps; those share the `member` role on purpose (no approval layer).
  - PM/BA rights are **per project**. `canPlanProject` = admin, OR the
    project's `lead_id` (shown as "PM"), OR a pm/ba in `project_members`.
    `getProjectById`/`getProjectsForWorkspace` return `memberIds` for this.
    Assigning a task adds the assignee to the team (`addToTeam`).
  - Executives: `requireWorkspaceMember` rejects every non-GET for them, and
    `denyRole("executive")` keeps them out of tasks, activity log, reports,
    analytics and documents. They can't be assignees, project PMs or team
    members. The frontend never loads tasks for them. Their landing view is
    `executive`, which is `ExecutiveDashboard`, backed by
    `GET /executive/summary`.
  - Only admin/pm create projects. Only admin changes roles or invites.
- **Task workflow (BRD Appendix A)**: statuses `todo`, `in_progress`,
  `blocked`, `on_hold`, `done`. Anything not `done` is open, so
  `status <> 'done'` queries still hold.
  - Only planners create or delete tasks. A non-planner assignee may change
    **status only**: the PATCH refuses any other field whose value differs
    (`PLANNER_FIELDS`).
  - Reopening (done → anything) is planner-only and needs `reopenReason`. It
    writes `task_status_history`, adds a "Reopened: …" comment and notifies
    the assignees.
  - Completing a parent with open sub-tasks is a 400.
  - Completion and blocking notify the project's PM/BA (`getProjectPlannerIds`).
  - The board card's tick only completes; reopening happens in the dialog.
- **Payments (BRD §5.1)**: `payment_milestones` and `payment_receipts`, in
  `routes/payments.routes.js`. Status is derived, never stored
  (`paymentStatus`): Paid only when receipts cover the amount.
  - Amounts are visible to `executive` and `accounts` only, and editable by
    `accounts` only. PM/BA get `statusOnly()`, a **whitelist**, for the
    projects they plan.
  - Admin and members get 403. Never add amount fields to the PM/BA shape or
    to the project list (`contract_value` is deliberately not in the project
    selects).
  - The `payments:changed` socket event is a ping with no data.
- **schema.sql exception**: the old v5 block that re-added the two-state
  `tasks_status_check` is wrapped in a guard, because it re-runs on every
  migrate and would reject the new statuses. It's the only edit to an
  earlier block. Everything else is still appended.
- **Loader**: `LogoLoader` in `components/common.jsx` (CSS-3D coin of `/logo.png`, styles
  `.pmy-loader`/`.pmy-coin*` at the end of plane.css) is for full-screen
  loading only. Inline loading keeps `Spinner`.

## What this is

PM-Yangkhor: a project management tool for Yangkhor Private Limited, forked
from PMDAMC (built for DAMC, Bhutan). Multi-workspace,
multi-project task management with realtime updates.

## Tech stack

- **Backend**: Node.js + Express + Socket.IO + Postgres (`pg` pool, raw SQL,
  no ORM), multer for file uploads to local disk
- **Frontend**: React (Vite) + socket.io-client + recharts + lucide-react,
  in layered modules under `frontend/src` (split out of the old single
  `App.jsx` in Dec 2026). See "Frontend structure" below.
- **Database**: Supabase-hosted Postgres in production, plain Postgres
  locally
- **Deploy**: the Yangkhor VM (Ubuntu, nginx, pm2, Let's Encrypt) with a
  separate staging copy. See README §4–5

## Frontend structure

Layers, lowest first. A module imports only from its own layer or lower;
there are no import cycles, and keep it that way.

- `lib/` — plain JS, no React: constants (statuses, NAV, roles per view),
  formatting, dates, money, recurrence, task helpers.
- `components/` — shared UI: `common.jsx` (Avatar, chips, loaders,
  contexts), `DateField.jsx`, `task/` (card, dialog, attachments,
  reminders, recurrence, sub-tasks), `header/`, `sidebar/`, meetings, etc.
- `views/` — one screen each (dashboard, board, team, calendar, Activity
  Log, files, milestones, Gantt, payments, executive, admin, Super Admin).
- `Workspace.jsx` — the signed-in shell (sidebar, header, data loading,
  task saving). `App.jsx` — routes and the sign-in gate only.
- `auth/` — sessions (see below). `context/`, `pages/` as before.

Every view is lazy-loaded: `VIEW_LOADERS` in `Workspace.jsx`, inside one
`<Suspense>`, and prefetched once the app is idle. A new screen is a file
in `views/` exporting a named component, registered in `VIEW_LOADERS`.
Libraries are split into cached vendor chunks in `vite.config.js`. Keep
every module well under Babel's 500 KB limit (the old single file hit it).

## Sessions and sign-in (production rules)

- Access token: JWT, **5 minutes**, **in memory only** (never
  localStorage). Carries `sid` (session id). `authenticate` checks the
  session row on every request, so sign-out and revocation are immediate.
- Refresh: httpOnly `pmy_session` cookie (`<sid>.<secret>`, SameSite=Strict,
  Path=/api/auth, Secure on https). Only a sha256 of the secret is stored
  (`sessions` table). Every refresh rotates it; the previous secret is
  honoured for 60 s (two tabs), and a replay after that revokes the session
  (theft). `/auth/refresh` and `/auth/logout` require the `X-PMY-Session: 1`
  header (CSRF).
- Limits (env): `SESSION_IDLE_MINUTES` (15), `SESSION_WARN_SECONDS` (60),
  `SESSION_MAX_HOURS` (12). The server enforces idle at refresh time from
  the idle time the browser reports, and sends the limits to the browser.
- Browser (`frontend/src/auth/session.js`): activity shared across tabs
  (localStorage, written at most once a second), one tab refreshes at a time
  (Web Locks) and shares the token (BroadcastChannel), wall-clock timing so
  a sleeping laptop signs out on wake. `SessionTimeoutDialog` warns before
  the idle limit; only "Stay signed in" dismisses it. All API calls go
  through `authFetch` in `api.js` (refresh ahead, one retry on
  `token_expired`, sign out on `session_ended`).
- Password change keeps this session and ends the others; a password reset
  or an admin reset ends all of them. Sockets join `session:<sid>` and get
  `session:ended`, then are disconnected.
- Login throttle: 10 failed attempts per address+email, or 50 per address,
  in 15 minutes (in memory, one API process).
- Tests: `npm run test:sessions` (needs a seeded local DB; it moves session
  clocks directly in the database).

## Critical: schema.sql is append-only and idempotent

`backend/db/schema.sql` is the single migration file — there is no
migrations folder with numbered files. Every change goes at the END of this
file, using `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ADD COLUMN IF NOT
EXISTS`, etc. It must be safe to run against a database at ANY previous
version, including fresh. `npm run migrate` runs it in an explicit
transaction (BEGIN/COMMIT/ROLLBACK on one client) — this was a deliberate
fix after discovering the simple-query-protocol approach wasn't reliably
atomic. Don't revert that.

**A real, previously-hit bug worth knowing about**: any `information_schema`
query MUST filter `table_schema = 'public'` explicitly. Supabase's built-in
`auth.users` table also has columns like `role`, and an unfiltered query can
silently match the wrong table across schemas.

## Permission model (BRD v1.0 — current state matters)

The roles and rules are in "PM-Yangkhor additions" above. The old
admin/lead/member model is gone (`lead` was migrated to `pm`). Every
boundary for tasks is in `tasks.routes.js`: `isManager` (= `canPlanProject`),
`isOwnerOf` (assignee or collaborator), `canTouchTask` (files, links,
reminders) and the `PLANNER_FIELDS` check in PATCH. Everyone in the workspace
except executives can read every task and comment on it.

The rules have changed across sessions as client requirements changed. Verify
them by reading the code, not from a past description. The API test that
proves them per role is described in HANDOFF.md.

## Tenders and delivery lifecycle (BRD v2.2)

- Backend: `src/tenders/` and `src/lifecycle/`, each split into `rules.js`
  (pure functions: status gates, progress, warranty/AMC status, coverage gaps)
  and `routes.js`. Keep business rules in `rules.js` so they stay testable.
  Executives are refused on both (`denyRole("executive")`); their read-only
  view is `GET /executive/tenders` and `/executive/lifecycle`.
- Roles: `procurement` (and `admin`) manage tenders (`canManageTenders`).
  Everyone else sees only tenders where they own a checklist item or were
  handed the award. **Money is need-to-know**: amounts, financial items and
  financial documents are visible only to executives, accounts, and members
  with `workspace_members.tender_finance` (admins grant it; admin has no
  implicit access). Strip them server-side with `presentTender` /
  `presentItem`, never only in the UI.
- Progress counts mandatory, applicable *leaf* items. No items means
  `percent: null` (shown "Not configured"), never 100%. Win rate is null
  with no decided bids.
- Status changes go through `statusError(next, tender, items)`. No-bid,
  withdrawn, cancelled, unsuccessful and deadline-missed need a reason;
  submitted needs date, method and evidence. Deadline changes need a reason and
  keep `original_closing_at`. Everything is written to `tender_events`.
- Awarded → handover to a PM → `POST /:id/convert` creates the project in a
  transaction (`FOR UPDATE`, unique `tenders.project_id`). One project per
  tender; 409 on a second try.
- Lifecycle is for people who plan the project (`canPlanProject`): UAT cycles
  and findings, warranties, AMC terms. Status comes from *confirmed* dates;
  planned dates are a suggestion. An AMC never starts by itself: approval
  status is separate from coverage. Changing confirmed dates or a signed-off
  cycle needs `changeReason` and is logged in `lifecycle_events`.
- Reminders: `utils/lifecycleReminders.js` runs hourly, deduplicated through
  `reminder_log`. Day offsets come from `REMIND_TENDER_DAYS` (7,3,1),
  `REMIND_DOCUMENT_EXPIRY_DAYS` (30,7,1), `REMIND_UAT_DAYS` (7,3,1),
  `REMIND_COVERAGE_DAYS` (90,60,30,7); "expiring soon" is
  `LIFECYCLE_EXPIRING_SOON_DAYS` (30).
- Test: `npm run test:tenders` (73 checks, needs a freshly seeded local DB).

## Recurring activities — occurrences are real rows, not virtual

`tasks.recurrence` (JSONB) holds the repeat rule and lives ONLY on the first
task of a series ("the head", `recurrence_parent_id IS NULL`). Every later
occurrence is an ordinary task row pointing back at the head via
`recurrence_parent_id`. This was chosen deliberately over computing
occurrences on read: they have to be individually completable, assignable,
commentable and attachable, and this way the board, calendar, dashboard and
the due-soon reminder sweep all handle them with zero changes.

- Rule shape and expansion: `backend/src/utils/recurrence.js`. All date
  maths is on `'YYYY-MM-DD'` strings via **UTC noon** Date objects — these
  are calendar dates, not instants, and noon is what stops a server
  timezone from shifting a date by a day. Monthly anchors on the ORIGINAL
  day-of-month, so a series starting on the 31st doesn't degrade to the
  28th permanently after one February.
- Generation: `backend/src/utils/recurrenceRunner.js`, 60-day horizon, run
  inline after a save AND on an hourly sweep (same pattern as
  `reminders.js`). It is idempotent, backed by the partial unique index
  `uq_tasks_recurrence_occurrence (recurrence_parent_id, due)` — two
  overlapping sweeps cannot race a duplicate through.
- Editing a rule deletes only **untouched** future occurrences
  (`deleteUntouchedFutureOccurrences`: still `todo`, no comments, no
  attachments, no ticked subtasks) and regenerates. Never widen that filter
  to "all future occurrences" — it would silently destroy work someone has
  already done.
- Deleting a series head calls `promoteNextSeriesHead` FIRST, because
  `recurrence_parent_id` cascades — without the promotion, deleting the
  first activity would take the whole series with it.
- **Exception dates are what make deletion stick.** `tasks.recurrence_exdates`
  (DATE[], on the head) lists dates the generator must never recreate.
  Deleting an occurrence records its date there. Without this the sweep saw
  a "missing" date in the series and refilled it, so a deleted activity came
  straight back and the whole series looked impossible to remove — a real
  bug reported from production. Never generate without filtering `exDates`,
  and carry the array across in `promoteNextSeriesHead`.
- `PATCH` with a `recurrence` OBJECT on a non-head task is rejected (400):
  a schedule needs the series' own start date as its anchor. But
  `recurrence: null` from an occurrence IS accepted and stops the series via
  its head — "Stop repeating" has to work from whichever occurrence the user
  happens to be looking at, because they don't know which one is first.

## Dates are always dd/mm/yyyy — never use a bare `<input type="date">`

A native date input renders in the BROWSER's locale, so the same field shows
`09/15/2026` to one person and `15/09/2026` to another and the markup can't
control it. This office reads day-first, and the US order was a real source
of misreading. Every date input in the app therefore uses the `DateField`
component in `components/DateField.jsx`: a text input we format ourselves (always
dd/mm/yyyy, tolerant of `5/9/26` and `5-9-2026` on input, rejects
impossible dates like 31/02), plus a calendar button that opens the native
picker via `showPicker()` with a `.click()` fallback. The native input is
still in the DOM but is 1px and transparent — it drives the picker and
never renders the value.

If you add a date field, use `DateField`. A raw `type="date"` will silently
be US-formatted for some users. The only legitimate `type="date"` in the
codebase is the hidden one inside `DateField` itself.

## Tasks have a time RANGE

`due_time` is the START time and `end_time` is the optional end — added
after people took to writing "2–4 PM" into activity titles. Render both
through `formatTimeRange(start, end)` so every surface shows a range
identically. An end time with no start, or one that isn't strictly after
the start, is rejected server-side in `tasks.routes.js` (`validateTimeRange`),
and the PATCH path validates the range as it will BE after the patch —
changing only the start can invalidate an end time that's already stored.
Recurring occurrences inherit both times; `generateForTask` builds its head
object by hand, so any new task field has to be added there too or it
silently won't be copied onto occurrences.

## Activity-log blocks: two getters, only one has `content`

`getActivityLogById` deliberately selects everything EXCEPT `content` (it's
used for ownership checks). Anything that reads or rewrites the blocks must
use `getActivityLogWithContent` — reaching for the wrong one gives you
`content === undefined` and a confusing "that activity is no longer there"
rather than a crash. Hit during the complete/pending work.

Block status (`block.status`: "done" | "pending" | absent) is changed through
`PATCH /activity-log/:date/blocks/:index/status`, which mutates one block
server-side. Don't replace it with a client-side read-modify-write of the
whole entry — that races with a concurrent edit in another tab.

## Live data: fetch-once lists are a bug waiting to happen

`broadcastTaskChange` already fires on every task change including comments,
and the workspace socket room reaches everyone. Any list that renders
other people's contributions must SUBSCRIBE, not just fetch on mount — task
comments shipped fetch-once and produced a "member comments are invisible to
everyone else" report that looked like a permissions bug and wasn't. The
pattern to copy is in `Comments`: `socket.on("task:changed", …)` filtered by
`reason` and `taskId`, cleaned up on unmount. `ActivityComments` does the
same with `activity:comment`.

## The "stage now, upload after save" pattern

Files can't go in a JSON body. Established pattern, used in three places
(subtask creation, milestone creation, task creation): the creation form
lets the user stage files/links locally in React state (`pendingFiles`,
`pendingLinks`), the resource is created first via JSON (getting a real
id), then staged links/files upload via real follow-up API calls, matched
back by array position (order is preserved by the backend in both create
and update paths). See `PendingFilesLinks` (`components/task/Attachments.jsx`)
and `saveDraft` (`Workspace.jsx`) for the canonical implementation — replicate this pattern, don't
invent a new one.

## Testing convention

Every change in this project has historically been verified against a real
Postgres instance and, for frontend changes, a real Playwright browser
session — not just code review. If Postgres/Playwright aren't already set
up in the environment: `apt-get install postgresql postgresql-contrib`,
`service postgresql start`, `su postgres -c "psql -c \"ALTER USER postgres
PASSWORD 'postgres';\""`. Local DB conventions: `PGSSL=false`,
`DATABASE_URL=postgresql://postgres:postgres@localhost:5432/<dbname>`.

Background processes (backend/frontend dev servers) do NOT survive between
separate tool calls in some sandboxed environments — start them and run
tests in the same command/session, don't assume a `node src/index.js &`
from one step is still running in the next.

## Demo/seed accounts (backend/src/seed.js)

One workspace, "Yangkhor", with an `@yangkhor.test` account for every role.
The table is in README §2. Passwords by role: Admin@1234, Exec@1234,
Manager@1234 (PM), Analyst@1234 (BA), Accounts@1234, Procure@1234
(procurement), Member@1234 (delivery).
`npm run seed` skips if `karma@yangkhor.test` exists. `--reset` deletes
`@yangkhor.test` accounts and the workspaces they created first. It refuses
`NODE_ENV=production`.

## lucide-react icon imports — watch for JS built-in collisions

Several icon names in `lucide-react` collide with JavaScript built-ins:
`Image`, `Table`, and `Map` are icons AND native JS constructors. This
codebase already aliases the first two (`Image as ImageIcon`, `Table as
TableIcon`) — follow that same pattern for any new icon import before using
it, don't just `import { Map }` directly. A real instance of this shipped
broken and crashed the entire app on load (`Map is not a constructor`,
because it shadowed `new Map()` used elsewhere for actual caching) — caught
only by an actual browser test, not by the build or a syntax check, since
`Map is not a constructor` is a runtime error that only surfaces when that
code path actually executes.

## Branding

App is branded PM-Yangkhor with the Yangkhor logo (`frontend/public/logo.png`,
favicon alongside) and Yangkhor blue as the accent. Priority and status
colours (red, amber, blue, teal) are kept distinct from the accent for
readability. Portfolio charts use `--chart-done/open/overdue/risk/muted`
(plane.css), and every chart has a legend with counts, so colour is never
the only cue.

**Three themes, four choices.** `data-theme` is `dark`, `light` or `warm`;
the user's stored *preference* adds `system`, which resolves via
`prefers-color-scheme` and re-resolves when the OS flips. Preference and
painted theme are separate values in `ThemeContext` on purpose — collapsing
them loses the user's choice the moment the OS changes. Warm is a light
scheme on a cream ground: its status colours are shifted warm (deeper red,
ochre amber) rather than copied from the light theme, which glares against
cream. Any new colour needs a value in all three blocks, or that theme
silently falls back to whatever was last set.

## Deploy checklist reminder

`CORS_ORIGIN` and `APP_URL` on the backend must exactly match the real
frontend URL (no trailing slash, correct protocol) — this has been the
single most common deploy issue across every session. If someone reports a
CORS error after deploying, check these two env vars first before anything
else.

## Gantt chart (`GanttView` in `views/GanttView.jsx`)

Read-only, frontend-only: derived from `tasks`, `projects` and
`getWorkspaceMilestones`. Day maths uses the same UTC-noon day numbers as
everywhere else (`ganttDay`); timestamps (`completedAt`) go through
`localDateStr` first so a late-evening completion lands on the right day.
Sticky label column and header are pure CSS (`.tfh-gantt*` in styles.css,
theme tokens only). If you add a project/task date field, decide whether
the bar or block should use it here.

## Reminder activities (`tasks.reminder_from`)

Set server-side in the task PATCH (tasks.routes.js), never by the client:
an unfinished task whose existing due date is before today, moved to a
LATER date, gets `reminder_from = COALESCE(reminder_from, old due)` — the
first due date survives further moves. Excluded: done (before or in the same
save), moved earlier, not yet overdue, a recurrence series head. An explicit
`reminderFrom: null` in the body clears it and wins over the rule.
`wouldBecomeReminder` in `lib/dates.js` mirrors the rule for the dialog's live
preview — change both together. `ReminderTag` is the one renderer; reports
get it folded into the title in `reportData.js`. Not copied onto recurring
occurrences (`generateForTask`) on purpose.

## README.md

Has a running "What's new in this round" changelog at the top of each
major change, moved to "Previously shipped" over time. Keep adding to it in
the same style when you ship something — it's the project's own memory
across sessions, in addition to this file.