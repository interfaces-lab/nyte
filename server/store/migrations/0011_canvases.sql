-- A canvas an agent drew, compiled, shown at the tool call that first drew it.
-- Drawing it again by its ID replaces it there and counts a revision.
CREATE TABLE canvases (
	chat TEXT NOT NULL REFERENCES chats (id),
	id TEXT NOT NULL,
	call TEXT NOT NULL,
	title TEXT NOT NULL,
	code TEXT NOT NULL,
	runtime INTEGER NOT NULL,
	height INTEGER NOT NULL,
	revision INTEGER NOT NULL,
	PRIMARY KEY (chat, id)
) STRICT;
