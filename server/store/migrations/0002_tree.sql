CREATE TABLE contents (
	hash TEXT PRIMARY KEY,
	body TEXT NOT NULL
) STRICT;

CREATE TABLE entries (
	id TEXT PRIMARY KEY,
	chat TEXT NOT NULL,
	parent TEXT REFERENCES entries (id),
	at TEXT NOT NULL,
	content TEXT NOT NULL REFERENCES contents (hash)
) STRICT;

CREATE INDEX entries_chat_parent ON entries (chat, parent);

CREATE TABLE heads (
	chat TEXT PRIMARY KEY,
	tip TEXT NOT NULL REFERENCES entries (id)
) STRICT;
