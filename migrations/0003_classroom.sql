CREATE TABLE runs (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES owners(id),
 data TEXT NOT NULL, link TEXT UNIQUE, expires INTEGER NOT NULL,
 created INTEGER NOT NULL, started INTEGER, extra INTEGER NOT NULL DEFAULT 0,
 closed INTEGER, revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX teacher_runs ON runs(owner,created);
CREATE TABLE attempts (
 id TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id), seat TEXT NOT NULL,
 ordinal INTEGER NOT NULL, disposition TEXT, furthest INTEGER NOT NULL DEFAULT 0, current INTEGER NOT NULL DEFAULT 1,
 writer TEXT UNIQUE, pending TEXT UNIQUE, generation INTEGER NOT NULL DEFAULT 1,
 assignment TEXT NOT NULL, draft TEXT NOT NULL DEFAULT '{}', position INTEGER NOT NULL DEFAULT 0,
 revision INTEGER NOT NULL DEFAULT 0, extra INTEGER NOT NULL DEFAULT 0,
 received INTEGER NOT NULL, submitted INTEGER, receipt TEXT, marks TEXT NOT NULL DEFAULT '{}',
 UNIQUE(run,seat,ordinal)
);
CREATE UNIQUE INDEX active_seat ON attempts(run,seat) WHERE current=1;
CREATE TABLE journal (
 attempt TEXT NOT NULL REFERENCES attempts(id), generation INTEGER NOT NULL,
 batch TEXT NOT NULL, arrival INTEGER NOT NULL, data TEXT NOT NULL,
 PRIMARY KEY(attempt,generation,batch)
);
CREATE TABLE run_actions (
 run TEXT NOT NULL REFERENCES runs(id), actor TEXT NOT NULL REFERENCES owners(id),
 at INTEGER NOT NULL, details TEXT NOT NULL
);
CREATE TABLE former_writers (
 digest TEXT PRIMARY KEY, attempt TEXT NOT NULL REFERENCES attempts(id), generation INTEGER NOT NULL
);
CREATE TABLE conflicts (
 attempt TEXT NOT NULL REFERENCES attempts(id), arrival INTEGER NOT NULL, data TEXT NOT NULL
);
CREATE INDEX attempt_conflicts ON conflicts(attempt);
