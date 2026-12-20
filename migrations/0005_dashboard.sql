ALTER TABLE attempts ADD COLUMN grade INTEGER;
ALTER TABLE attempts ADD COLUMN scale INTEGER NOT NULL DEFAULT 12;
CREATE TABLE activity (
 cursor INTEGER PRIMARY KEY AUTOINCREMENT,
 run TEXT NOT NULL REFERENCES runs(id),
 attempt TEXT NOT NULL UNIQUE REFERENCES attempts(id) ON DELETE CASCADE,
 receipt_id INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX run_cursor ON activity(run,cursor);
INSERT INTO activity(run,attempt) SELECT run,id FROM attempts;

CREATE TABLE profile_settings (
 owner TEXT PRIMARY KEY REFERENCES owners(id), epoch TEXT NOT NULL
);
CREATE TABLE observations (
 attempt TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
 generation INTEGER NOT NULL, admitted INTEGER NOT NULL,
 alias TEXT NOT NULL, history TEXT, shared INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(attempt,generation)
);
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
CREATE TRIGGER journal_activity AFTER INSERT ON journal BEGIN
 INSERT INTO activity(run,attempt) SELECT run,id FROM attempts WHERE id=new.attempt
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;
CREATE TRIGGER conflict_activity AFTER INSERT ON conflicts BEGIN
 INSERT INTO activity(run,attempt) SELECT run,id FROM attempts WHERE id=new.attempt
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;
CREATE TRIGGER admitted_profile AFTER INSERT ON observations BEGIN
 INSERT INTO activity(run,attempt) SELECT run,id FROM attempts WHERE id=new.attempt
 ON CONFLICT(attempt) DO UPDATE SET cursor=excluded.cursor;
END;
