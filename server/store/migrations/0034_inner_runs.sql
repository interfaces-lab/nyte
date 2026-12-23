-- A run of a subagent that an external agent runs inside itself, which only that agent's process can go on with.
ALTER TABLE runs ADD COLUMN inner_run INTEGER NOT NULL DEFAULT 0;
