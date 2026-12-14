-- A desk: a named set of chat tabs, each with its pane layout, and the
-- workbench of each folder. body holds the tabs and benches as JSON, which
-- the desks package reads and writes whole; revision counts its changes.
CREATE TABLE desks (
	id TEXT PRIMARY KEY,
	label TEXT NOT NULL,
	position INTEGER NOT NULL,
	revision INTEGER NOT NULL,
	body TEXT NOT NULL
) STRICT;
