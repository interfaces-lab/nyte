CREATE TABLE runs (
	id TEXT PRIMARY KEY,
	chat TEXT NOT NULL,
	input TEXT NOT NULL REFERENCES entries (id),
	tip TEXT NOT NULL REFERENCES entries (id),
	status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'stopped')),
	error TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE UNIQUE INDEX runs_live ON runs (chat) WHERE status IN ('queued', 'running');

CREATE INDEX runs_status ON runs (status, id);
