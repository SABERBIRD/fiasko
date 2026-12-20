CREATE TABLE deliveries (
 attempt TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
 generation INTEGER NOT NULL, batch TEXT NOT NULL, fingerprint TEXT NOT NULL,
 revision INTEGER NOT NULL, arrival INTEGER NOT NULL, receipt TEXT,
 PRIMARY KEY(attempt,generation,batch)
);
CREATE TABLE privacy (
 owner TEXT PRIMARY KEY REFERENCES owners(id), days INTEGER NOT NULL CHECK(days BETWEEN 1 AND 30)
);
ALTER TABLE conflicts ADD COLUMN fingerprint TEXT;
ALTER TABLE conflicts ADD COLUMN reason TEXT;
ALTER TABLE conflicts ADD COLUMN decision TEXT;
CREATE UNIQUE INDEX single_conflict ON conflicts(attempt,fingerprint);
ALTER TABLE journal ADD COLUMN last_seq INTEGER;
CREATE INDEX journal_age ON journal(arrival);
CREATE INDEX conflict_age ON conflicts(arrival);
