-- Wrapped keys of each teacher (docs/encryption.md). The server stores them but
-- cannot open them: they are encrypted with a key derived from the teacher key.
CREATE TABLE vaults (
 owner TEXT PRIMARY KEY REFERENCES owners(id),
 data TEXT NOT NULL CHECK(json_valid(data)),
 created INTEGER NOT NULL
);
