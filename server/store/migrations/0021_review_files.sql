CREATE TABLE review_files (
	path TEXT PRIMARY KEY,
	base TEXT,
	created INTEGER NOT NULL,
	chats TEXT NOT NULL,
	version INTEGER NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
) STRICT;
