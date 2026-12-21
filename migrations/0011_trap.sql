-- The agent trap (docs/agents.md, measure 6): site-wide counters per day and
-- per hint layer. Opens are counted when the game page is served; levels are
-- counted by the class rooms from what learners' pages report. No names, no
-- devices: only numbers.
CREATE TABLE trap_stats (
 day TEXT NOT NULL,
 layer TEXT NOT NULL,
 opens INTEGER NOT NULL DEFAULT 0,
 passed INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(day,layer)
);
