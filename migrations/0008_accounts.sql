-- Teacher accounts. auth and recovery are SHA-256 hashes of values derived in
-- the browser; keys holds only keys wrapped in the browser (docs/encryption.md).
CREATE TABLE accounts (
 owner TEXT PRIMARY KEY REFERENCES owners(id),
 email TEXT NOT NULL UNIQUE,
 auth TEXT NOT NULL,
 recovery TEXT NOT NULL,
 kdf TEXT NOT NULL CHECK(json_valid(kdf)),
 keys TEXT NOT NULL CHECK(json_valid(keys)),
 created INTEGER NOT NULL,
 updated INTEGER NOT NULL
);
