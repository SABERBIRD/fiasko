-- End-to-end encryption (docs/encryption.md). Production held no data when this
-- was written, so the plaintext tables are replaced instead of migrated.
DROP TABLE IF EXISTS records;
DROP TABLE IF EXISTS authoring;
-- Questions, classes, tests and settings: one sealed box per document. The
-- server sees only kind, id, size and times.
CREATE TABLE docs (
 owner TEXT NOT NULL REFERENCES owners(id),
 kind TEXT NOT NULL CHECK(kind IN ('questions','classes','tests','settings')),
 id TEXT NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)),
 revision INTEGER NOT NULL DEFAULT 1,
 created INTEGER NOT NULL,
 updated INTEGER NOT NULL,
 archived INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(owner,kind,id)
);
CREATE INDEX active_docs ON docs(owner,archived);
-- teacher: sealed with the account key (names, answer keys, run key).
-- student: sealed with the run key (questions and options, no answer keys).
ALTER TABLE runs ADD COLUMN teacher TEXT;
ALTER TABLE runs ADD COLUMN student TEXT;
ALTER TABLE runs ADD COLUMN join_until INTEGER;
-- akey: the attempt key sealed to the teacher's public key.
-- summary: counts for the learner, sealed with the attempt key by the teacher.
-- review: points and grade, sealed with the account key.
ALTER TABLE attempts ADD COLUMN akey TEXT;
ALTER TABLE attempts ADD COLUMN summary TEXT;
ALTER TABLE attempts ADD COLUMN review TEXT;
-- Used inside one batch to make several document writes all-or-nothing.
CREATE TABLE doc_guard (ok INTEGER NOT NULL);
