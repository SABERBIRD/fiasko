-- Storage agreed on 20 December 2026 (docs/architecture.md, "Storage"): a run
-- lives in its class room (Durable Object, migrations/room.sql) while it goes,
-- then as two files in R2. D1 keeps only an index. Production held no runs when
-- this was written, so the run tables move out instead of being migrated.
DROP TRIGGER IF EXISTS admitted_profile;
DROP TRIGGER IF EXISTS changed_attempt;
DROP TRIGGER IF EXISTS conflict_activity;
DROP TRIGGER IF EXISTS journal_activity;
DROP TRIGGER IF EXISTS new_attempt;
DROP TRIGGER IF EXISTS student_contact;
DROP TABLE IF EXISTS activity;
DROP TABLE IF EXISTS agent_marks;
DROP TABLE IF EXISTS observations;
DROP TABLE IF EXISTS deliveries;
DROP TABLE IF EXISTS conflicts;
DROP TABLE IF EXISTS former_writers;
DROP TABLE IF EXISTS journal;
DROP TABLE IF EXISTS run_actions;
DROP TABLE IF EXISTS attempts;
DROP TABLE IF EXISTS runs;
DROP TABLE IF EXISTS media;
-- One row per run, written by the room: the teacher's sealed copy for the
-- runs list, the link digest for joining, counts, and which files exist.
-- version: the latest answers file (NULL while the run has never been saved).
-- history: the version of the history file, NULL once it is deleted.
CREATE TABLE run_index (
 id TEXT PRIMARY KEY,
 owner TEXT NOT NULL REFERENCES owners(id),
 created INTEGER NOT NULL,
 link TEXT UNIQUE,
 expires INTEGER NOT NULL,
 join_until INTEGER,
 started INTEGER,
 closed INTEGER,
 extra INTEGER NOT NULL DEFAULT 0,
 submitted INTEGER NOT NULL DEFAULT 0,
 joined INTEGER NOT NULL DEFAULT 0,
 minutes INTEGER NOT NULL,
 seats INTEGER NOT NULL,
 teacher TEXT NOT NULL,
 version INTEGER,
 history INTEGER,
 archived INTEGER
);
CREATE INDEX teacher_index ON run_index(owner,created);
-- Points and grade for one attempt, sealed with the account key. Saved by the
-- teacher's page a few seconds after the last change.
CREATE TABLE reviews (
 run TEXT NOT NULL,
 attempt TEXT NOT NULL,
 owner TEXT NOT NULL REFERENCES owners(id),
 box TEXT NOT NULL CHECK(json_valid(box)),
 updated INTEGER NOT NULL,
 PRIMARY KEY(run,attempt)
);
-- Browsers seen across runs, only when the teacher turned this on. The alias
-- is a digest; the room keeps its own per-run copy for "same browser" marks.
CREATE TABLE profile_seen (
 owner TEXT NOT NULL REFERENCES owners(id),
 run TEXT NOT NULL,
 seat TEXT NOT NULL,
 attempt TEXT NOT NULL,
 generation INTEGER NOT NULL,
 admitted INTEGER NOT NULL,
 history TEXT NOT NULL,
 shared INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(attempt,generation)
);
CREATE INDEX profile_history ON profile_seen(history);
CREATE INDEX profile_age ON profile_seen(admitted);
-- Pictures are sealed files in R2 (media/<owner>/<id>); D1 lists them.
CREATE TABLE media (
 owner TEXT NOT NULL REFERENCES owners(id),
 id TEXT NOT NULL,
 size INTEGER NOT NULL,
 created INTEGER NOT NULL,
 PRIMARY KEY(owner,id)
);
