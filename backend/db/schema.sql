-- Team Flow Hub schema v2 — multi-workspace
-- Safe to run against a fresh database OR the v1 schema (idempotent, backfills
-- existing users/tasks into a "Default Workspace" instead of losing them).
-- Run via `npm run migrate` (see src/migrate.js).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

/* ---------------- users (auth + profile only — no team-specific fields) ---------------- */

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#6E9BFF',
  initials TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_path TEXT;

/* ---------------- workspaces ---------------- */

CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Team member',
  is_lead BOOLEAN NOT NULL DEFAULT false,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, user_id)
);

-- Only relevant on a genuinely fresh table (is_lead still exists) — on a
-- database that's already been upgraded past v3, this column is gone and
-- the role-based index further down supersedes it. Guarded so `npm run
-- migrate` stays safe to run repeatedly, at any point in a deployment's history.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workspace_members' AND column_name = 'is_lead'
  ) THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS one_lead_per_workspace ON workspace_members (workspace_id) WHERE is_lead = true';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_members_workspace ON workspace_members(workspace_id);

/* role: 'admin' (workspace owner) | 'lead' (assigned by admin) | 'member' (default).
   Superseded is_lead below once backfilled — see the v3 migration block. */
ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member'
  CHECK (role IN ('admin', 'lead', 'member'));

/* ---------------- projects ---------------- */

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_projects_workspace ON projects(workspace_id);

CREATE TABLE IF NOT EXISTS workspace_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at TIMESTAMPTZ,
  UNIQUE (workspace_id, email)
);

CREATE INDEX IF NOT EXISTS idx_workspace_invites_email ON workspace_invites(lower(email));

/* ---------------- tasks ---------------- */

CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  assignee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  due DATE,
  due_time TIME,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_time TIME;

CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks(workspace_id);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_completed_at ON tasks(completed_at);

/* ---------------- subtasks ---------------- */

CREATE TABLE IF NOT EXISTS subtasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  done BOOLEAN NOT NULL DEFAULT false,
  position INT NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id);

/* ---------------- notifications ---------------- */

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  task_title TEXT,
  message TEXT NOT NULL,
  read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

/* ---------------- password resets ---------------- */

CREATE TABLE IF NOT EXISTS password_resets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
CREATE INDEX IF NOT EXISTS idx_password_resets_token ON password_resets(token_hash);

/* ---------------- task attachments (photos & files) ---------------- */

CREATE TABLE IF NOT EXISTS task_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_task_attachments_task ON task_attachments(task_id);

/* ---------------- task comments (flat, chronological — not threaded) ---------------- */

CREATE TABLE IF NOT EXISTS task_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id, created_at);

/* ---------------- task links (external URLs, alongside files) ---------------- */

CREATE TABLE IF NOT EXISTS task_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  added_by UUID REFERENCES users(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_task_links_task ON task_links(task_id);

/* ---------------- project-level reference documents (not tied to one task) ---------------- */

CREATE TABLE IF NOT EXISTS project_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_documents_project ON project_documents(project_id);

/* ---------------- backfill: v1 -> v2 (safe no-op on a fresh database) ---------------- */

DO $$
DECLARE
  has_legacy_role BOOLEAN;
  has_wm_is_lead BOOLEAN;
  has_users_is_lead BOOLEAN;
  default_ws_id UUID;
  first_user_id UUID;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role'
  ) INTO has_legacy_role;

  IF has_legacy_role THEN
    RAISE NOTICE 'Legacy v1 schema detected — migrating existing data into a Default Workspace.';

    SELECT id INTO first_user_id FROM users ORDER BY created_at ASC LIMIT 1;

    IF first_user_id IS NOT NULL THEN
      INSERT INTO workspaces (name, slug, created_by)
      VALUES ('Default Workspace', 'default-workspace-' || substr(gen_random_uuid()::text, 1, 8), first_user_id)
      RETURNING id INTO default_ws_id;

      -- Only reference is_lead on either side if it's actually still there —
      -- a DB that's been migrated before (even partially) may already have
      -- dropped one side of this without the other.
      SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workspace_members' AND column_name = 'is_lead') INTO has_wm_is_lead;
      SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'is_lead') INTO has_users_is_lead;

      -- Dynamic SQL here on purpose: these statements reference users.role /
      -- users.is_lead, columns that don't exist in every deployment's
      -- history, AND workspace_members has its own same-named role column.
      -- A plain embedded statement can get validated against the live
      -- catalog even inside a branch that never executes, and an unqualified
      -- "role" can resolve against the wrong table in that validation. Using
      -- EXECUTE defers parsing to actual runtime, and every column below is
      -- explicitly qualified so there's no ambiguity left to resolve.
      IF has_wm_is_lead AND has_users_is_lead THEN
        EXECUTE format(
          'INSERT INTO workspace_members (workspace_id, user_id, title, is_lead)
           SELECT %L::uuid, u.id, COALESCE(u.role, ''Team member''), COALESCE(u.is_lead, false)
           FROM users u
           ON CONFLICT (workspace_id, user_id) DO NOTHING',
          default_ws_id
        );
      ELSE
        EXECUTE format(
          'INSERT INTO workspace_members (workspace_id, user_id, title)
           SELECT %L::uuid, u.id, COALESCE(u.role, ''Team member'')
           FROM users u
           ON CONFLICT (workspace_id, user_id) DO NOTHING',
          default_ws_id
        );
      END IF;

      UPDATE tasks SET workspace_id = default_ws_id WHERE workspace_id IS NULL;

      UPDATE notifications n SET workspace_id = t.workspace_id
      FROM tasks t WHERE n.task_id = t.id AND n.workspace_id IS NULL;
    END IF;

    ALTER TABLE users DROP COLUMN IF EXISTS role;
    ALTER TABLE users DROP COLUMN IF EXISTS is_lead;
  END IF;
END $$;

-- Once every task has a workspace, enforce it going forward.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tasks WHERE workspace_id IS NULL) THEN
    ALTER TABLE tasks ALTER COLUMN workspace_id SET NOT NULL;
  END IF;
END $$;

/* ---------------- backfill: v2 -> v3 (roles + projects) ---------------- */

DO $$
DECLARE
  has_is_lead BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workspace_members' AND column_name = 'is_lead'
  ) INTO has_is_lead;

  IF has_is_lead THEN
    RAISE NOTICE 'Deriving admin/lead/member roles from legacy is_lead + workspace ownership.';

    -- The workspace creator becomes admin.
    UPDATE workspace_members wm
    SET role = 'admin'
    FROM workspaces w
    WHERE w.id = wm.workspace_id AND w.created_by = wm.user_id;

    -- Whoever was flagged is_lead (and isn't already admin) becomes lead.
    UPDATE workspace_members
    SET role = 'lead'
    WHERE is_lead = true AND role <> 'admin';

    -- Workspaces with no admin row yet (creator no longer a member, edge case)
    -- promote the earliest-joined member instead so every workspace has an owner.
    UPDATE workspace_members wm
    SET role = 'admin'
    WHERE wm.id = (
      SELECT id FROM workspace_members wm2
      WHERE wm2.workspace_id = wm.workspace_id
      ORDER BY joined_at ASC LIMIT 1
    )
    AND NOT EXISTS (
      SELECT 1 FROM workspace_members wm3
      WHERE wm3.workspace_id = wm.workspace_id AND wm3.role = 'admin'
    );

    ALTER TABLE workspace_members DROP COLUMN IF EXISTS is_lead;
    DROP INDEX IF EXISTS one_lead_per_workspace;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS one_lead_per_workspace
  ON workspace_members (workspace_id) WHERE role = 'lead';

-- Every workspace needs at least one admin — belt-and-suspenders for fresh
-- workspaces created before this migration ran (createWorkspace already
-- sets role='admin' for new ones, this only matters for edge cases).
UPDATE workspace_members wm
SET role = 'admin'
WHERE NOT EXISTS (SELECT 1 FROM workspace_members wm2 WHERE wm2.workspace_id = wm.workspace_id AND wm2.role = 'admin')
  AND wm.id = (SELECT id FROM workspace_members wm3 WHERE wm3.workspace_id = wm.workspace_id ORDER BY joined_at ASC LIMIT 1);

-- Bucket any pre-existing tasks (created before "projects" existed) into a
-- single "General" project per workspace so nothing is orphaned.
DO $$
DECLARE
  ws RECORD;
  new_project_id UUID;
  owner_id UUID;
BEGIN
  IF EXISTS (SELECT 1 FROM tasks WHERE project_id IS NULL) THEN
    FOR ws IN SELECT DISTINCT workspace_id FROM tasks WHERE project_id IS NULL LOOP
      SELECT user_id INTO owner_id FROM workspace_members WHERE workspace_id = ws.workspace_id AND role = 'admin' LIMIT 1;

      INSERT INTO projects (workspace_id, name, description, created_by)
      VALUES (ws.workspace_id, 'General', 'Everything that existed before projects were introduced.', owner_id)
      RETURNING id INTO new_project_id;

      UPDATE tasks SET project_id = new_project_id
      WHERE workspace_id = ws.workspace_id AND project_id IS NULL;
    END LOOP;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tasks WHERE project_id IS NULL) THEN
    ALTER TABLE tasks ALTER COLUMN project_id SET NOT NULL;
  END IF;
END $$;

/* ---------------- backfill: v3 -> v4 (platform admin) ---------------- */

-- Grandfather in anyone who has ever created a workspace as a platform admin,
-- so gating workspace creation to platform admins doesn't lock existing
-- deployments out of ever creating another one. Only runs once — if a
-- platform admin already exists (e.g. set via PLATFORM_ADMIN_EMAILS), this
-- is skipped entirely so it never overrides a deliberate setup.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE is_platform_admin = true) THEN
    UPDATE users SET is_platform_admin = true
    WHERE id IN (SELECT DISTINCT created_by FROM workspaces WHERE created_by IS NOT NULL);
  END IF;
END $$;

/* ---------------- backfill: v4 -> v5 (collapse board to Tasks / Completed) ---------------- */

-- Old boards had 4 stages (backlog/progress/review/done). Simplified down to
-- just 2: 'todo' and 'done'. Constraint must be dropped BEFORE remapping
-- data, since the old constraint doesn't allow 'todo' as a value yet.
-- Guarded: once the Yangkhor workflow constraint exists (see "task workflow"
-- at the end), re-adding this two-state check would reject live rows.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tasks_status_check' AND pg_get_constraintdef(oid) LIKE '%in_progress%'
  ) THEN
    ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
    UPDATE tasks SET status = 'todo' WHERE status IN ('backlog', 'progress', 'review');
    ALTER TABLE tasks ALTER COLUMN status SET DEFAULT 'todo';
    ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK (status IN ('todo', 'done'));
  END IF;
END $$;

/* ---------------- v6: due-soon reminders, post at signup, project deadline/completion, milestones ---------------- */

-- Tracks whether the "2 days left" reminder has already been sent for a
-- task, so the reminder sweep doesn't re-notify every time it runs. Reset
-- whenever the due date changes (handled in application code).
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_reminder_sent BOOLEAN NOT NULL DEFAULT false;

-- Captured at registration ("Product Designer" etc.) and used as the
-- starting post/designation when this person is added to a workspace,
-- instead of a generic "Team member" default. Still editable per-workspace
-- afterwards via the Team page.
ALTER TABLE users ADD COLUMN IF NOT EXISTS default_title TEXT;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS deadline DATE;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS completed_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- v7 update: client now wants MULTIPLE milestones per project, shown in
-- sequence — this replaces the original "exactly one" design. The UNIQUE
-- constraint below only fires on a genuinely fresh install; existing
-- databases have theirs dropped further down in the v7 backfill section.
CREATE TABLE IF NOT EXISTS project_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  target_date DATE,
  position INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE project_milestones ADD COLUMN IF NOT EXISTS position INT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_project_milestones_project ON project_milestones(project_id, position);

/* ---------------- v7: multiple milestones, holidays, project links, richer subtasks, activity log ---------------- */

-- Drop the old "exactly one milestone" constraint if this database was
-- created before multiple-milestones was requested. Safe no-op otherwise.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'project_milestones'
      AND constraint_type = 'UNIQUE' AND constraint_name = 'project_milestones_project_id_key'
  ) THEN
    ALTER TABLE project_milestones DROP CONSTRAINT project_milestones_project_id_key;
  END IF;
END $$;

-- Links attached to a milestone, shown in sequence alongside it.
CREATE TABLE IF NOT EXISTS milestone_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id UUID NOT NULL REFERENCES project_milestones(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  position INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_milestone_links_milestone ON milestone_links(milestone_id, position);

-- Workspace-wide holidays, shown on the calendar.
CREATE TABLE IF NOT EXISTS holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  name TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, date)
);
CREATE INDEX IF NOT EXISTS idx_holidays_workspace ON holidays(workspace_id, date);

-- Project-level reference links (alongside the existing project documents).
CREATE TABLE IF NOT EXISTS project_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_project_links_project ON project_links(project_id);

-- Subtasks become richer: an optional time range, a description, and their
-- own files/links — effectively small tasks-within-a-task.
ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS start_time TIME;
ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS end_time TIME;
ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS subtask_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subtask_id UUID NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_subtask_attachments_subtask ON subtask_attachments(subtask_id);

CREATE TABLE IF NOT EXISTS subtask_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subtask_id UUID NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_subtask_links_subtask ON subtask_links(subtask_id);

-- Personal activity log. `content` is a JSON array of blocks — either
-- {type: "text", text: "..."} or {type: "table", rows: [["a","b"], ...]} —
-- so a single entry can contain any number of tables, added one at a time.
CREATE TABLE IF NOT EXISTS activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL,
  content JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, workspace_id, entry_date)
);
CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON activity_logs(user_id, entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_workspace ON activity_logs(workspace_id, entry_date DESC);

/* ---------------- v8: milestone files, project team membership ---------------- */

-- Files attached to a milestone, alongside its links. Same pattern as
-- task_attachments/project_documents.
CREATE TABLE IF NOT EXISTS milestone_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id UUID NOT NULL REFERENCES project_milestones(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_milestone_attachments_milestone ON milestone_attachments(milestone_id);

-- Explicit "who's on this project" membership — separate from task
-- assignment (you can still assign a task to anyone in the workspace;
-- this is just the organizational team list shown on the project).
CREATE TABLE IF NOT EXISTS project_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_members_project ON project_members(project_id);

/* ---------------- per-project lead — separate from the workspace-wide lead ---------------- */
-- A project can have its own lead (any workspace member, chosen by the
-- workspace admin), distinct from the one workspace-wide Lead role. That
-- person gets manager-level rights (edit any task, manage milestones, mark
-- the project complete) scoped to just this project.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES users(id) ON DELETE SET NULL;

/* ---------------- optional project start date, for the roadmap view ---------------- */
-- Nullable on purpose: existing projects have no reliable "planned start"
-- separate from when the row was created, and backfilling one would just be
-- a guess. The roadmap falls back to created_at when this is absent — new
-- projects can set a real one going forward for a more accurate timeline.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS start_date DATE;
-- Manual sort order for drag-to-reorder in the sidebar. Nullable: existing
-- rows stay null and fall back to name ordering until first reordered.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS position INTEGER;

/* ---------------- activity log attachments — files attached to a day's entry ---------------- */
-- Time and links live inline in each text block's own JSON (content is
-- already flexible JSONB, no migration needed for those) — but real files
-- need actual storage, so they get their own table, same pattern as every
-- other attachment table in this schema.
CREATE TABLE IF NOT EXISTS activity_log_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_log_id UUID NOT NULL REFERENCES activity_logs(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_activity_log_attachments_log ON activity_log_attachments(activity_log_id);

/* Comments on a day's activity-log entry — so a supervisor or teammate can
   respond to what someone logged, shown right under that person's entry in
   the Team Log rather than buried out of sight. */
CREATE TABLE IF NOT EXISTS activity_log_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_log_id UUID NOT NULL REFERENCES activity_logs(id) ON DELETE CASCADE,
  author_id UUID REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_activity_log_comments_log ON activity_log_comments(activity_log_id, created_at ASC);
/* ---------------- recurring activities ---------------- */
-- A task can define a repeat rule; the rule lives on the FIRST task of the
-- series ("the series head") and every later occurrence is a real, ordinary
-- task row pointing back at it via recurrence_parent_id. Deliberately not a
-- virtual/computed occurrence: occurrences must be individually
-- completable, assignable, commentable and attachable, exactly like any
-- other task, and every existing query (board, dashboard, calendar,
-- reminders) then works on them with no change at all.
--
-- recurrence shape (validated in backend/src/utils/recurrence.js):
--   { freq: 'daily' | 'weekly' | 'monthly',
--     interval: <int >= 1>,
--     byWeekday: [0..6]        -- weekly only, 0 = Sunday
--     until: 'YYYY-MM-DD' | null }
-- "Every weekday" is just weekly with byWeekday [1,2,3,4,5] — one less
-- concept in the data model, same result.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence JSONB;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence_parent_id UUID REFERENCES tasks(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_tasks_recurrence_parent ON tasks(recurrence_parent_id);
-- Makes occurrence generation idempotent at the database level: the sweep
-- can run as often as it likes and re-inserting a date that already exists
-- is a no-op rather than a duplicate. This is the safety net — the
-- generator also checks first, but two overlapping sweeps must not be able
-- to race a double insert through.
CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_recurrence_occurrence
  ON tasks(recurrence_parent_id, due)
  WHERE recurrence_parent_id IS NOT NULL;

/* ---------------- recurring activities: exception dates ---------------- */
-- Dates the generator must NOT recreate. Without this, deleting a single
-- occurrence was pointless: the next hourly sweep saw a "missing" date in
-- the series and helpfully put it back, so the activity appeared to repeat
-- forever and could not be removed. Deleting an occurrence now records its
-- date here, on the series head, and generation skips it.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence_exdates DATE[] NOT NULL DEFAULT '{}';

/* ---------------- activities that run from one time to another ---------------- */
-- `due_time` has always been the START time. Meetings and site visits have an
-- end too, and people were writing "2–4 PM" into the title to express it.
-- Nullable on purpose: plenty of activities are a single moment (or all-day)
-- and forcing an end time on those would be noise. Subtasks already had
-- start_time/end_time — this brings tasks in line with them.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS end_time TIME;

/* ---------------- meeting / discussion notes on a task ---------------- */
-- Separate from `description`: description is what the activity IS, these
-- are the minutes of what was SAID when it happened. Keeping them apart
-- means the brief stays readable after a long meeting is written up, and
-- the notes can be surfaced on their own.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS meeting_notes TEXT NOT NULL DEFAULT '';


/* ---------------- profile photos live in the database ---------------- */
-- Uploaded files used to be written to the server's own filesystem. On
-- Render that disk is EPHEMERAL: every deploy and every restart wipes it
-- while the database row survives, so a profile photo vanished and the
-- person was back to their initials with no explanation. Photos are small
-- and bounded (one per person, capped at 4MB), so the honest fix is to keep
-- the bytes in Postgres, where they outlive any restart.
-- avatar_path is deliberately LEFT IN PLACE: existing rows still point at a
-- file, and the read path falls back to it when the bytes aren't here yet.
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_data BYTEA;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_mime TEXT;

/* ---------------- a second person on the same activity ---------------- */
-- One activity is regularly given to two people ("you two handle this
-- together"). Modelled as one extra nullable column rather than a join
-- table on purpose: every screen, filter, report and permission check in
-- this codebase reads `assignee_id`, and a many-to-many would have meant
-- rewriting all of them at once. A second slot is what was asked for and
-- what the work actually looks like — if a third is ever needed, THAT is
-- the moment to introduce the join table.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assignee_2_id UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_2 ON tasks(assignee_2_id) WHERE assignee_2_id IS NOT NULL;


/* ---------------- personal appearance: theme + accent colour ---------------- */
-- Each person's own look, stored on THEIR account so it follows them to any
-- computer and survives signing out. Never shown to or applied for anyone
-- else — /users/me is the only place it is read.
-- Both nullable: NULL means "not chosen yet", which the client distinguishes
-- from an explicit choice so a device's existing theme can be adopted on first
-- sign-in instead of being overwritten with a default.
ALTER TABLE users ADD COLUMN IF NOT EXISTS theme_preference TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS accent_color TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_theme_preference_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_theme_preference_check
      CHECK (theme_preference IS NULL OR theme_preference IN ('system', 'light', 'warm', 'dark'));
  END IF;
  -- A preset name, or a #rrggbb colour. Validated in the route as well; this
  -- is the guarantee if anything ever writes around it.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_accent_color_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_accent_color_check
      CHECK (accent_color IS NULL OR accent_color ~ '^(damc|blue|indigo|purple|pink|red|orange|yellow|teal|graphite|#[0-9a-fA-F]{6})$');
  END IF;
END $$;

/* ---------------- background tint strength ---------------- */
-- How strongly the accent colours the page, cards and dividers: off, subtle
-- or rich. NULL = never chosen, which the client resolves per accent (off for
-- the default DAMC Green, subtle for any other colour) so the stock look is
-- unchanged for anyone who has never opened the Appearance panel.
ALTER TABLE users ADD COLUMN IF NOT EXISTS accent_tint TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_accent_tint_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_accent_tint_check
      CHECK (accent_tint IS NULL OR accent_tint IN ('off', 'subtle', 'rich'));
  END IF;
END $$;

/* ---------------- task reminders (Google Calendar style) ---------------- */
-- Reminders on a task, set like a calendar event's notifications:
-- "10 minutes before" or "1 day before", by in-app notification or email.
-- minutes_before counts back from the task's start: due date + due_time,
-- or 9:00 AM office time on the due date for a task with no time. sent_at is
-- set when the reminder goes out. The sweep claims rows by setting it, so a
-- reminder fires once even with two server instances running. It is also set
-- (without sending) for a reminder whose moment had already passed when it
-- was created or rescheduled, so nothing fires late.
CREATE TABLE IF NOT EXISTS task_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  minutes_before INT NOT NULL CHECK (minutes_before BETWEEN 0 AND 40320),
  method TEXT NOT NULL DEFAULT 'notification' CHECK (method IN ('notification', 'email')),
  sent_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (task_id, minutes_before, method)
);
CREATE INDEX IF NOT EXISTS idx_task_reminders_task ON task_reminders(task_id);
CREATE INDEX IF NOT EXISTS idx_task_reminders_pending ON task_reminders(task_id) WHERE sent_at IS NULL;

/* ---------------- super admin: password change invalidates old sessions ---------------- */
-- When a password changes (the user's own reset, or a Super Admin resetting
-- it), every token issued before that moment stops working. Without this, a
-- JWT is valid for 30 days whatever happens, so "I reset their password" did
-- not actually lock out whoever had the old one.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

/* ---------------- reminder activities ---------------- */
-- An unfinished activity whose due date had passed, moved to a later date
-- (handed out again as a reminder). Holds the ORIGINAL due date so every
-- surface can say "(Reminder from 26/11/2026)". Kept through further
-- reschedules — it records when the work was first due, not the last move.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS reminder_from DATE;

/* ================================================================== */
/* PM-Yangkhor                                                         */
/* ================================================================== */

/* ---------------- work-item IDs ("PORK-12") ---------------- */
-- Every task gets a short, stable, human ID made of its project's
-- identifier and a per-project running number, so people can say "PORK-12"
-- in a meeting or a chat instead of describing the task. Numbers come from a
-- counter on the project row, bumped inside the INSERT's own transaction, so
-- two people creating tasks at the same moment can never get the same number.
-- Done by trigger rather than in application code so EVERY insert path —
-- single create, bulk add, recurring occurrences, the seed — gets one.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS identifier TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS task_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS sequence_id INTEGER;

-- "Pork Marketing" -> "PM", "Egg Import 2026" -> "EI2", "Website" -> "WEB".
CREATE OR REPLACE FUNCTION pmy_identifier_from_name(n TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(NULLIF(
    CASE WHEN array_length(w, 1) >= 2
      THEN upper(substr(array_to_string(ARRAY(SELECT left(x, 1) FROM unnest(w) x), ''), 1, 4))
      ELSE upper(left(w[1], 3))
    END, ''), 'PRJ')
  FROM (SELECT regexp_split_to_array(trim(regexp_replace(coalesce(n, ''), '[^A-Za-z0-9 ]', ' ', 'g')), '\s+') AS w) s
$$;

CREATE OR REPLACE FUNCTION pmy_project_identifier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.identifier IS NULL OR btrim(NEW.identifier) = '' THEN
    NEW.identifier := pmy_identifier_from_name(NEW.name);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_projects_identifier ON projects;
CREATE TRIGGER trg_projects_identifier BEFORE INSERT ON projects
  FOR EACH ROW EXECUTE FUNCTION pmy_project_identifier();

-- A task moved to another project takes the next number THERE, like Plane:
-- "PORK-12" can't keep a number from a project it no longer belongs to.
CREATE OR REPLACE FUNCTION pmy_task_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.sequence_id IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN RETURN NEW; END IF;
  UPDATE projects SET task_seq = task_seq + 1 WHERE id = NEW.project_id RETURNING task_seq INTO NEW.sequence_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_tasks_sequence ON tasks;
CREATE TRIGGER trg_tasks_sequence BEFORE INSERT OR UPDATE OF project_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION pmy_task_sequence();

-- Backfill (idempotent: only rows still missing a value).
UPDATE projects SET identifier = pmy_identifier_from_name(name) WHERE identifier IS NULL OR btrim(identifier) = '';
WITH numbered AS (
  SELECT id, project_id,
         (SELECT COALESCE(MAX(sequence_id), 0) FROM tasks m WHERE m.project_id = t.project_id)
           + row_number() OVER (PARTITION BY project_id ORDER BY created_at, id) AS seq
  FROM tasks t WHERE sequence_id IS NULL
)
UPDATE tasks t SET sequence_id = numbered.seq FROM numbered WHERE t.id = numbered.id;
UPDATE projects p SET task_seq = GREATEST(p.task_seq, COALESCE((SELECT MAX(sequence_id) FROM tasks t WHERE t.project_id = p.id), 0));

/* ---------------- sub-tasks are real tasks ---------------- */
-- A sub-task is an ordinary task row with parent_id set, so it has every
-- feature a task has (assignees, dates, time range, status, priority,
-- comments, files, links, reminders, "Reminder from", Gantt, reports)
-- without a second implementation of any of them. One level deep: a sub-task
-- cannot have sub-tasks (enforced in tasks.routes.js). Deleting a task
-- deletes its sub-tasks. The legacy `subtasks` checklist table is left as it
-- was and is no longer written to.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES tasks(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id) WHERE parent_id IS NOT NULL;

/* ---------------- project folders (sidebar explorer) ---------------- */
-- Folders group projects in the sidebar, like folders in VS Code's explorer.
-- They nest (parent_id). They are only for organising: a folder never owns
-- a project's data, so deleting a folder moves its contents up one level
-- (done in the route, before the row goes) and never deletes a project.
CREATE TABLE IF NOT EXISTS project_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES project_folders(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_project_folders_workspace ON project_folders(workspace_id);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES project_folders(id) ON DELETE SET NULL;

/* ================================================================== */
/* Yangkhor BRD v1.0 — core release                                    */
/* ================================================================== */

/* ---------------- roles ---------------- */
-- Access roles from the BRD (section 3):
--   admin     users, settings, project access. No finance.
--   executive CEO/CTO. Read-only portfolio and finance dashboard; never an assignee.
--   pm        project setup; creates, assigns and reopens work in their projects.
--   ba        creates, assigns and reopens work in their projects.
--   accounts  payment milestones, invoices and receipts (amounts).
--   member    delivery staff: Lead Developer, Developer, QA, DevOps. The
--             designation (workspace_members.title) says which; the rights
--             are the same, since the BRD makes no one an approval layer.
-- The old single workspace-wide 'lead' becomes a PM. The one-lead index
-- created further up stays harmless: no row can hold 'lead' any more.
ALTER TABLE workspace_members DROP CONSTRAINT IF EXISTS workspace_members_role_check;
UPDATE workspace_members SET role = 'pm' WHERE role = 'lead';
ALTER TABLE workspace_members ADD CONSTRAINT workspace_members_role_check
  CHECK (role IN ('admin', 'executive', 'pm', 'ba', 'accounts', 'member', 'procurement'));

/* ---------------- task workflow ---------------- */
-- To Do -> In Progress -> Completed, with Blocked and On Hold (Appendix A.1).
-- Everything that isn't 'done' still counts as open, so existing queries
-- written as status <> 'done' keep their meaning.
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check
  CHECK (status IN ('todo', 'in_progress', 'blocked', 'on_hold', 'done'));

-- Every status change, so a reopened task keeps its earlier completion and
-- the reason it was reopened (Appendix A, step 7).
CREATE TABLE IF NOT EXISTS task_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_status_history_task ON task_status_history(task_id, created_at);

/* ---------------- project portfolio fields ---------------- */
-- status covers the states that aren't "completed"; completion itself stays
-- on completed_at, which the sidebar, reports and Gantt already read.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_name TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS project_type TEXT NOT NULL DEFAULT 'new_development';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS health TEXT NOT NULL DEFAULT 'not_assessed';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS contract_ref TEXT NOT NULL DEFAULT '';
-- Approved contract amount: maintained by Accounts only (BR-07).
ALTER TABLE projects ADD COLUMN IF NOT EXISTS contract_value NUMERIC(14, 2);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'BTN';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_project_type_check') THEN
    ALTER TABLE projects ADD CONSTRAINT projects_project_type_check
      CHECK (project_type IN ('new_development', 'enhancement', 'internal', 'warranty', 'amc'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_status_check') THEN
    ALTER TABLE projects ADD CONSTRAINT projects_status_check CHECK (status IN ('active', 'on_hold', 'cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_health_check') THEN
    ALTER TABLE projects ADD CONSTRAINT projects_health_check
      CHECK (health IN ('on_track', 'at_risk', 'off_track', 'not_assessed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_contract_value_check') THEN
    ALTER TABLE projects ADD CONSTRAINT projects_contract_value_check CHECK (contract_value IS NULL OR contract_value >= 0);
  END IF;
END $$;

/* ---------------- payment milestones and receipts ---------------- */
-- Kept apart from delivery milestones (project_milestones) on purpose: a
-- delivered milestone is not a paid one (section 5.1). Payment status is
-- derived, never stored: Paid once verified receipts cover the amount.
CREATE TABLE IF NOT EXISTS payment_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  deliverable TEXT NOT NULL DEFAULT '',
  due_date DATE,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
  invoice_no TEXT NOT NULL DEFAULT '',
  invoiced_on DATE,
  position INT NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_milestones_project ON payment_milestones(project_id, position);

CREATE TABLE IF NOT EXISTS payment_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_milestone_id UUID NOT NULL REFERENCES payment_milestones(id) ON DELETE CASCADE,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  received_on DATE NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_milestone ON payment_receipts(payment_milestone_id);

/* ---------------- board order ---------------- */
-- Card order within a board column, shared by everyone (drag and drop).
-- NULL = never placed: those cards follow the placed ones, by due date.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS board_position DOUBLE PRECISION;

/* ---------------- meetings ---------------- */
-- A member's meetings, entered on their Activity Log and shown on the
-- calendar: theirs under "My calendar", everyone's under "Team". Attendees
-- (other members) see the meeting on their own calendar too.
CREATE TABLE IF NOT EXISTS meetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  meeting_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME,
  title TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  attendee_ids UUID[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT meetings_end_after_start CHECK (end_time IS NULL OR end_time > start_time)
);
CREATE INDEX IF NOT EXISTS idx_meetings_workspace_date ON meetings(workspace_id, meeting_date);
CREATE INDEX IF NOT EXISTS idx_meetings_user_date ON meetings(user_id, meeting_date);
CREATE INDEX IF NOT EXISTS idx_meetings_attendees ON meetings USING GIN (attendee_ids);

/* ---------------- sign-in sessions ---------------- */
-- One row per signed-in browser. The browser holds "<id>.<secret>" in an
-- httpOnly cookie; only a hash of the secret is stored. Every refresh
-- rotates the secret (the previous one stays valid for a short grace window
-- so two tabs refreshing at once don't sign each other out). A session ends
-- when it is idle too long, reaches its absolute lifetime, is signed out, or
-- an old secret is replayed after the grace window (likely theft).
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_hash TEXT NOT NULL,
  prev_refresh_hash TEXT,
  prev_valid_until TIMESTAMPTZ,
  user_agent TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_active ON sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

/* ================================================================== */
/* Yangkhor BRD v2.2 — tenders and the delivery lifecycle              */
/* ================================================================== */

/* ---------------- roles ---------------- */
-- procurement  Procurement Officer (§3): tenders, their checklists and
--              handover. Sees tender amounts only with tender_finance.
-- A BDM is a PM whose designation says BDM; Lead Developer stays a
-- designation of 'member' (an optional technical role, never an approver).
ALTER TABLE workspace_members DROP CONSTRAINT IF EXISTS workspace_members_role_check;
ALTER TABLE workspace_members ADD CONSTRAINT workspace_members_role_check
  CHECK (role IN ('admin', 'executive', 'pm', 'ba', 'accounts', 'member', 'procurement'));
-- Explicit permission to see tender amounts and financial proposal files
-- (§7.1). CEO/CTO and Accounts see them without it.
ALTER TABLE workspace_members ADD COLUMN IF NOT EXISTS tender_finance BOOLEAN NOT NULL DEFAULT false;

/* ---------------- tenders (§7) ---------------- */
CREATE TABLE IF NOT EXISTS tenders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  code TEXT NOT NULL,                       -- TND-2026-001, unique per workspace
  title TEXT NOT NULL,
  reference_no TEXT NOT NULL DEFAULT '',
  client_agency TEXT NOT NULL DEFAULT '',
  tender_type TEXT NOT NULL DEFAULT 'development'
    CHECK (tender_type IN ('development', 'enhancement', 'amc', 'consultancy', 'supply', 'other')),
  source_url TEXT NOT NULL DEFAULT '',
  published_on DATE,
  closing_at TIMESTAMPTZ,                   -- current (possibly revised) deadline
  original_closing_at TIMESTAMPTZ,          -- as first published; never changed after
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'identified' CHECK (status IN (
    'identified', 'eligibility', 'bid_decision', 'in_preparation', 'internal_review', 'ready',
    'submitted', 'under_evaluation', 'awarded', 'unsuccessful',
    'no_bid', 'withdrawn', 'cancelled', 'deadline_missed')),
  -- eligibility and bid/no-bid
  eligibility_criteria TEXT NOT NULL DEFAULT '',
  eligibility_findings TEXT NOT NULL DEFAULT '',
  bid_decision TEXT NOT NULL DEFAULT 'pending' CHECK (bid_decision IN ('pending', 'bid', 'no_bid')),
  decision_approver TEXT NOT NULL DEFAULT '',
  decision_on DATE,
  decision_reason TEXT NOT NULL DEFAULT '',
  -- internal review before Ready
  review_by TEXT NOT NULL DEFAULT '',
  review_ref TEXT NOT NULL DEFAULT '',
  -- commercial (restricted)
  currency TEXT NOT NULL DEFAULT 'BTN',
  estimated_value NUMERIC(16, 2),
  quoted_amount NUMERIC(16, 2),
  bid_security_required BOOLEAN NOT NULL DEFAULT false,
  bid_security_amount NUMERIC(16, 2),
  bid_security_valid_until DATE,
  bid_security_status TEXT NOT NULL DEFAULT 'not_required'
    CHECK (bid_security_status IN ('not_required', 'pending', 'submitted', 'returned', 'forfeited')),
  -- submission and outcome
  submitted_at TIMESTAMPTZ,
  submission_method TEXT NOT NULL DEFAULT '',
  submission_evidence TEXT NOT NULL DEFAULT '',
  acknowledgement TEXT NOT NULL DEFAULT '',
  result_on DATE,
  award_ref TEXT NOT NULL DEFAULT '',
  outcome_reason TEXT NOT NULL DEFAULT '',
  -- award handover (§7.5)
  handover_to UUID REFERENCES users(id) ON DELETE SET NULL,
  handover_notes TEXT NOT NULL DEFAULT '',
  handover_at TIMESTAMPTZ,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tenders_code ON tenders(workspace_id, code);
-- One awarded tender, one project: a second conversion is refused here too.
CREATE UNIQUE INDEX IF NOT EXISTS idx_tenders_project ON tenders(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tenders_workspace_status ON tenders(workspace_id, status);

-- Checklist and task/subtask hierarchy (§7.3). Progress counts leaf items
-- that are mandatory and applicable.
CREATE TABLE IF NOT EXISTS tender_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id UUID NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES tender_items(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  mandatory BOOLEAN NOT NULL DEFAULT true,
  not_applicable BOOLEAN NOT NULL DEFAULT false,
  na_reason TEXT NOT NULL DEFAULT '',
  financial BOOLEAN NOT NULL DEFAULT false,  -- costing, financial proposal, bid security
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  planned_start DATE,
  due DATE,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'blocked', 'done')),
  completed_at TIMESTAMPTZ,
  evidence TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tender_items_tender ON tender_items(tender_id, position);
CREATE INDEX IF NOT EXISTS idx_tender_items_owner ON tender_items(owner_id) WHERE status <> 'done';

-- Documents with versions; financial ones are restricted like amounts.
CREATE TABLE IF NOT EXISTS tender_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id UUID NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'other' CHECK (category IN (
    'tor_rfp', 'amendment', 'eligibility', 'certificate', 'cv', 'experience',
    'technical_proposal', 'financial_proposal', 'bid_security', 'submission_receipt', 'other')),
  title TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  url TEXT NOT NULL DEFAULT '',
  stored_name TEXT,
  original_name TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  financial BOOLEAN NOT NULL DEFAULT false,
  expires_on DATE,                           -- certificates, bid security
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tender_documents_tender ON tender_documents(tender_id, category, title, version);

-- Audit trail: status and deadline changes, decisions, checklist activity.
CREATE TABLE IF NOT EXISTS tender_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id UUID NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  item_id UUID REFERENCES tender_items(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,                        -- status | deadline | item | decision | document | handover | edit
  message TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tender_events_tender ON tender_events(tender_id, created_at DESC);

/* ---------------- delivery lifecycle (§8) ---------------- */
-- UAT cycles: several per project (phase, module or release).
CREATE TABLE IF NOT EXISTS uat_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mandatory BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'not_scheduled' CHECK (status IN (
    'not_scheduled', 'scheduled', 'in_progress', 'findings_pending', 'retest_in_progress',
    'awaiting_signoff', 'signed_off', 'deferred', 'not_applicable')),
  status_reason TEXT NOT NULL DEFAULT '',     -- required for deferred / not applicable
  planned_start DATE,
  planned_end DATE,
  actual_start DATE,
  actual_end DATE,
  client_contact TEXT NOT NULL DEFAULT '',
  qa_id UUID REFERENCES users(id) ON DELETE SET NULL,
  environment TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT '',
  cases_planned INTEGER NOT NULL DEFAULT 0 CHECK (cases_planned >= 0),
  cases_executed INTEGER NOT NULL DEFAULT 0 CHECK (cases_executed >= 0),
  cases_passed INTEGER NOT NULL DEFAULT 0 CHECK (cases_passed >= 0),
  cases_failed INTEGER NOT NULL DEFAULT 0 CHECK (cases_failed >= 0),
  cases_blocked INTEGER NOT NULL DEFAULT 0 CHECK (cases_blocked >= 0),
  signoff_date DATE,
  signoff_by TEXT NOT NULL DEFAULT '',        -- the client's authorised signatory
  signoff_evidence TEXT NOT NULL DEFAULT '',  -- letter, email or document reference
  accepted_exceptions TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uat_planned_order CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start),
  CONSTRAINT uat_actual_order CHECK (actual_end IS NULL OR actual_start IS NULL OR actual_end >= actual_start)
);
CREATE INDEX IF NOT EXISTS idx_uat_cycles_project ON uat_cycles(project_id);

CREATE TABLE IF NOT EXISTS uat_findings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id UUID NOT NULL REFERENCES uat_cycles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_fix DATE,
  retest_status TEXT NOT NULL DEFAULT 'open' CHECK (retest_status IN ('open', 'fixed', 'retest_passed', 'retest_failed', 'deferred')),
  evidence TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_uat_findings_cycle ON uat_findings(cycle_id);

-- Warranty: status comes from confirmed dates (§8.2).
CREATE TABLE IF NOT EXISTS warranties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',             -- contract or phase
  applicable BOOLEAN NOT NULL DEFAULT true,
  na_reason TEXT NOT NULL DEFAULT '',
  duration_months INTEGER CHECK (duration_months IS NULL OR duration_months > 0),
  trigger_event TEXT NOT NULL DEFAULT 'go_live' CHECK (trigger_event IN ('go_live', 'acceptance', 'delivery', 'other')),
  trigger_date DATE,
  planned_start DATE,
  planned_end DATE,
  confirmed_start DATE,
  confirmed_end DATE,
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,  -- support owner
  contract_clause TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT warranty_planned_order CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start),
  CONSTRAINT warranty_confirmed_order CHECK (confirmed_end IS NULL OR confirmed_start IS NULL OR confirmed_end >= confirmed_start)
);
CREATE INDEX IF NOT EXISTS idx_warranties_project ON warranties(project_id);

-- AMC: one row per contract term; a renewal is a new row pointing back.
CREATE TABLE IF NOT EXISTS amc_terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  previous_term_id UUID REFERENCES amc_terms(id) ON DELETE SET NULL,
  contract_ref TEXT NOT NULL DEFAULT '',
  applicable BOOLEAN NOT NULL DEFAULT true,
  na_reason TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT '',
  sla TEXT NOT NULL DEFAULT '',
  duration_months INTEGER CHECK (duration_months IS NULL OR duration_months > 0),
  -- commercial approval, kept apart from coverage dates (§8.3)
  approval_status TEXT NOT NULL DEFAULT 'not_initiated' CHECK (approval_status IN (
    'not_initiated', 'proposal_pending', 'awaiting_approval', 'approved', 'not_renewed')),
  planned_start DATE,
  planned_end DATE,
  confirmed_start DATE,
  confirmed_end DATE,
  renewal_due DATE,
  renewal_owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  support_owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  agreement_evidence TEXT NOT NULL DEFAULT '',
  next_action TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT amc_planned_order CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start),
  CONSTRAINT amc_confirmed_order CHECK (confirmed_end IS NULL OR confirmed_start IS NULL OR confirmed_end >= confirmed_start)
);
CREATE INDEX IF NOT EXISTS idx_amc_terms_project ON amc_terms(project_id);

-- Audit for corrections, extensions and not-applicable decisions (§8.4).
CREATE TABLE IF NOT EXISTS lifecycle_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity TEXT NOT NULL CHECK (entity IN ('uat', 'finding', 'warranty', 'amc')),
  entity_id UUID NOT NULL,
  message TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lifecycle_events_entity ON lifecycle_events(entity, entity_id, created_at DESC);

-- Sent date-based reminders, so each fires once (tenders, UAT, warranty, AMC).
CREATE TABLE IF NOT EXISTS reminder_log (
  key TEXT PRIMARY KEY,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
