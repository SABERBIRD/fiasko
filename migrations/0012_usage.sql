-- The shared free limit (docs/architecture.md, «The shared free limit»): how
-- many Worker requests the whole Cloudflare account used today, read from
-- Cloudflare's analytics every 15 minutes by .github/workflows/usage.yml.
-- One row, numbers only.
CREATE TABLE usage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  day TEXT NOT NULL,
  requests INTEGER NOT NULL,
  read_at INTEGER NOT NULL
);
