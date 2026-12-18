-- A file agents changed that the owner hasn't reviewed all of: base is its
-- text as the owner last accepted it, NULL when an agent made the file and
-- none of it is kept yet. chats is a JSON array of the chats whose agents
-- wrote it, oldest first. version counts across every file, so a version is
-- never given twice.
CREATE TABLE review_files (
	path TEXT PRIMARY KEY,
	base TEXT,
	created INTEGER NOT NULL,
	chats TEXT NOT NULL,
	version INTEGER NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
) STRICT;
