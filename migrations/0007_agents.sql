CREATE TABLE agent_marks (
 run TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
 seat TEXT,
 at INTEGER NOT NULL
);
CREATE INDEX agent_run ON agent_marks(run,at);
