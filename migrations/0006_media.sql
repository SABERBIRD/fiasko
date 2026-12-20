CREATE TABLE media (
 owner TEXT NOT NULL REFERENCES owners(id),
 id TEXT NOT NULL,
 bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 262144),
 created INTEGER NOT NULL,
 PRIMARY KEY(owner,id)
);
