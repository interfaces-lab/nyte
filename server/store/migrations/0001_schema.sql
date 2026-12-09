CREATE TABLE server (
	one INTEGER PRIMARY KEY CHECK (one = 1),
	id TEXT NOT NULL,
	sequence INTEGER NOT NULL
) STRICT;

CREATE TABLE settings (
	name TEXT PRIMARY KEY,
	value TEXT NOT NULL
) STRICT;

CREATE TABLE blobs (
	name TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	version TEXT NOT NULL
) STRICT;

CREATE TABLE chats (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	folder TEXT NOT NULL,
	provider TEXT NOT NULL DEFAULT '',
	model TEXT NOT NULL DEFAULT '',
	thinking TEXT NOT NULL DEFAULT '',
	head TEXT REFERENCES entries (id),
	held INTEGER NOT NULL DEFAULT 0,
	parent TEXT REFERENCES chats (id),
	parent_run TEXT REFERENCES runs (id),
	parent_call TEXT NOT NULL DEFAULT '',
	background INTEGER NOT NULL DEFAULT 0,
	reported INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	sequence INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE INDEX chats_sequence ON chats (sequence);

CREATE INDEX chats_parent_run ON chats (parent_run);

CREATE INDEX chats_parent_sequence ON chats (parent, sequence);

CREATE TABLE entries (
	id TEXT PRIMARY KEY,
	chat TEXT NOT NULL REFERENCES chats (id),
	number INTEGER NOT NULL,
	parent TEXT REFERENCES entries (id),
	run TEXT NOT NULL REFERENCES runs (id) DEFERRABLE INITIALLY DEFERRED,
	at TEXT NOT NULL,
	body TEXT NOT NULL,
	snapshot TEXT NOT NULL DEFAULT '',
	sequence INTEGER NOT NULL,
	role TEXT NOT NULL GENERATED ALWAYS AS (coalesce(body ->> '$.role', '')) STORED
) STRICT;

CREATE UNIQUE INDEX entries_chat_number ON entries (chat, number);

CREATE INDEX entries_chat_sequence ON entries (chat, sequence);

CREATE INDEX entries_run ON entries (run);

CREATE TABLE runs (
	id TEXT PRIMARY KEY,
	chat TEXT NOT NULL REFERENCES chats (id),
	input TEXT NOT NULL REFERENCES entries (id),
	status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'stopping', 'completed', 'failed', 'stopped')),
	error TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	ended_at TEXT NOT NULL DEFAULT '',
	before TEXT NOT NULL DEFAULT '',
	after TEXT NOT NULL DEFAULT '',
	changes TEXT NOT NULL DEFAULT '',
	sequence INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX runs_live ON runs (chat) WHERE status IN ('queued', 'running', 'stopping');

CREATE INDEX runs_status ON runs (status, id);

CREATE INDEX runs_chat_sequence ON runs (chat, sequence);

CREATE TABLE inbox (
	position INTEGER PRIMARY KEY,
	id TEXT NOT NULL UNIQUE,
	chat TEXT NOT NULL REFERENCES chats (id),
	delivery TEXT NOT NULL CHECK (delivery IN ('steer', 'queue')),
	text TEXT NOT NULL,
	source TEXT REFERENCES chats (id),
	files TEXT NOT NULL
) STRICT;

CREATE TABLE questions (
	position INTEGER PRIMARY KEY,
	id TEXT NOT NULL UNIQUE,
	chat TEXT NOT NULL REFERENCES chats (id),
	run TEXT NOT NULL REFERENCES runs (id),
	call TEXT NOT NULL,
	text TEXT NOT NULL,
	options TEXT NOT NULL
) STRICT;

CREATE INDEX questions_chat ON questions (chat, position);

CREATE INDEX inbox_chat ON inbox (chat, position);

CREATE TABLE withdrawn (
	id TEXT PRIMARY KEY,
	chat TEXT NOT NULL REFERENCES chats (id),
	text TEXT NOT NULL,
	files TEXT NOT NULL
) STRICT;

CREATE TABLE terminals (
	id TEXT PRIMARY KEY,
	chat TEXT REFERENCES chats (id),
	folder TEXT NOT NULL,
	command TEXT NOT NULL,
	columns INTEGER NOT NULL,
	rows INTEGER NOT NULL,
	pid INTEGER NOT NULL,
	started_at INTEGER NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('running', 'exited', 'lost')),
	code INTEGER,
	resume TEXT,
	resume_dir TEXT,
	CHECK ((status = 'exited') = (code IS NOT NULL)),
	CHECK ((resume IS NULL) = (resume_dir IS NULL))
) STRICT;
