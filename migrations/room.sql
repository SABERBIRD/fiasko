-- Schema of one class room (Durable Object, room.js). Each running test has
-- its own small database with these tables; when the test is over the room
-- writes them to two files in R2 and empties itself (docs/architecture.md,
-- "Storage"). Statements are separated by blank lines.

CREATE TABLE runs (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL,
 data TEXT NOT NULL, link TEXT UNIQUE, expires INTEGER NOT NULL,
 created INTEGER NOT NULL, started INTEGER, extra INTEGER NOT NULL DEFAULT 0,
 closed INTEGER, revision INTEGER NOT NULL DEFAULT 1
, teacher TEXT, student TEXT, join_until INTEGER);

CREATE TABLE attempts (
 id TEXT PRIMARY KEY, run TEXT NOT NULL REFERENCES runs(id), seat TEXT NOT NULL,
 ordinal INTEGER NOT NULL, disposition TEXT, furthest INTEGER NOT NULL DEFAULT 0, current INTEGER NOT NULL DEFAULT 1,
 writer TEXT UNIQUE, pending TEXT UNIQUE, generation INTEGER NOT NULL DEFAULT 1,
 assignment TEXT NOT NULL, draft TEXT NOT NULL DEFAULT '{}', position INTEGER NOT NULL DEFAULT 0,
 revision INTEGER NOT NULL DEFAULT 0, extra INTEGER NOT NULL DEFAULT 0,
 received INTEGER NOT NULL, submitted INTEGER, receipt TEXT, marks TEXT NOT NULL DEFAULT '{}', grade INTEGER, scale INTEGER NOT NULL DEFAULT 12, akey TEXT, summary TEXT, review TEXT,
 UNIQUE(run,seat,ordinal)
);

CREATE TABLE activity (
 cursor INTEGER PRIMARY KEY AUTOINCREMENT,
 run TEXT NOT NULL REFERENCES runs(id),
 attempt TEXT NOT NULL UNIQUE REFERENCES attempts(id) ON DELETE CASCADE,
 receipt_id INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE agent_marks (
 run TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
 seat TEXT,
 at INTEGER NOT NULL
);

CREATE TABLE conflicts (
 attempt TEXT NOT NULL REFERENCES attempts(id), arrival INTEGER NOT NULL, data TEXT NOT NULL
, fingerprint TEXT, reason TEXT, decision TEXT);

CREATE TABLE deliveries (
 attempt TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
 generation INTEGER NOT NULL, batch TEXT NOT NULL, fingerprint TEXT NOT NULL,
 revision INTEGER NOT NULL, arrival INTEGER NOT NULL, receipt TEXT,
 PRIMARY KEY(attempt,generation,batch)
);

CREATE TABLE former_writers (
 digest TEXT PRIMARY KEY, attempt TEXT NOT NULL REFERENCES attempts(id), generation INTEGER NOT NULL
);

CREATE TABLE journal (
 attempt TEXT NOT NULL REFERENCES attempts(id), generation INTEGER NOT NULL,
 batch TEXT NOT NULL, arrival INTEGER NOT NULL, data TEXT NOT NULL, last_seq INTEGER,
 PRIMARY KEY(attempt,generation,batch)
);

CREATE TABLE observations (
 attempt TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
 generation INTEGER NOT NULL, admitted INTEGER NOT NULL,
 alias TEXT NOT NULL, history TEXT, shared INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(attempt,generation)
);

CREATE TABLE run_actions (
 run TEXT NOT NULL REFERENCES runs(id), actor TEXT NOT NULL,
 at INTEGER NOT NULL, details TEXT NOT NULL
);

CREATE INDEX teacher_runs ON runs(owner,created);

CREATE UNIQUE INDEX active_seat ON attempts(run,seat) WHERE current=1;

CREATE INDEX run_cursor ON activity(run,cursor);

CREATE INDEX agent_run ON agent_marks(run,at);

CREATE INDEX attempt_conflicts ON conflicts(attempt);

CREATE UNIQUE INDEX single_conflict ON conflicts(attempt,fingerprint);

CREATE INDEX conflict_age ON conflicts(arrival);

CREATE INDEX journal_age ON journal(arrival);

CREATE INDEX observation_age ON observations(admitted);

CREATE INDEX observation_history ON observations(history);

CREATE TRIGGER new_attempt AFTER INSERT ON attempts BEGIN
 INSERT INTO activity(run,attempt,receipt_id) VALUES(new.run,new.id,1);
END;

CREATE TRIGGER changed_attempt AFTER UPDATE ON attempts BEGIN
 INSERT INTO activity(run,attempt) VALUES(new.run,new.id)
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;

CREATE TRIGGER student_contact AFTER UPDATE OF received ON attempts BEGIN
 UPDATE activity SET receipt_id=receipt_id+1 WHERE attempt=new.id;
END;

CREATE TRIGGER conflict_activity AFTER INSERT ON conflicts BEGIN
 INSERT INTO activity(run,attempt) SELECT run,id FROM attempts WHERE id=new.attempt
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;

CREATE TRIGGER journal_activity AFTER INSERT ON journal BEGIN
 INSERT INTO activity(run,attempt) SELECT run,id FROM attempts WHERE id=new.attempt
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;

CREATE TRIGGER admitted_profile AFTER INSERT ON observations BEGIN
 INSERT INTO activity(run,attempt) SELECT run,id FROM attempts WHERE id=new.attempt
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;

CREATE TABLE trap (
 attempt TEXT PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
 opened INTEGER NOT NULL DEFAULT 0,
 passed INTEGER NOT NULL DEFAULT 0,
 layer TEXT,
 at INTEGER NOT NULL
);

CREATE TRIGGER trap_activity AFTER INSERT ON trap BEGIN
 INSERT INTO activity(run,attempt) SELECT run,id FROM attempts WHERE id=new.attempt
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;

CREATE TRIGGER trap_change AFTER UPDATE ON trap BEGIN
 INSERT INTO activity(run,attempt) SELECT run,id FROM attempts WHERE id=new.attempt
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;
