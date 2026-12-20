CREATE TABLE authoring (
  owner TEXT NOT NULL REFERENCES owners(id),
  kind TEXT NOT NULL CHECK(kind IN ('tests','snapshots')),
  id TEXT NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data)),
  revision INTEGER NOT NULL DEFAULT 1,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(owner,kind,id)
);
CREATE INDEX active_authoring ON authoring(owner,kind,archived,created);
