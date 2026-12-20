CREATE TABLE owners (id TEXT PRIMARY KEY);
INSERT INTO owners VALUES ('pilot');

CREATE TABLE sessions (
  digest TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES owners(id),
  expires INTEGER NOT NULL
);
CREATE INDEX session_expiry ON sessions(expires);
CREATE TABLE login_limits (source TEXT PRIMARY KEY, until_ms INTEGER NOT NULL, attempts INTEGER NOT NULL);
CREATE INDEX limit_expiry ON login_limits(until_ms);

-- Each roster or question is updated as a single aggregate.
CREATE TABLE records (
  owner TEXT NOT NULL REFERENCES owners(id),
  kind TEXT NOT NULL CHECK(kind IN ('classes','questions')),
  id TEXT NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data)),
  revision INTEGER NOT NULL DEFAULT 1,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(owner,kind,id)
);
CREATE INDEX active_records ON records(owner,kind,archived,created);
