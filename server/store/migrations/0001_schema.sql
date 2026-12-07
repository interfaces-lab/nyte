-- The one row that names this server and counts its writes. Every write that
-- changes a chat takes the next number, which is what a client's cursor
-- counts.
CREATE TABLE server (
	one INTEGER PRIMARY KEY CHECK (one = 1),
	id TEXT NOT NULL,
	sequence INTEGER NOT NULL
) STRICT;

-- What the owner chose for the whole server, such as the model a chat without
-- one of its own is answered with. value is JSON.
CREATE TABLE settings (
	name TEXT PRIMARY KEY,
	value TEXT NOT NULL
) STRICT;

-- What the engine keeps here: a provider's accounts, the last good model
-- catalog. The server never reads a value. version changes with every write,
-- which is what lets a writer say which value it is replacing.
CREATE TABLE blobs (
	name TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	version TEXT NOT NULL
) STRICT;

-- provider and model name the model the chat is answered with, and thinking
-- how hard it thinks; each is empty when the chat leaves it to the server's
-- default.
--
-- head is the entry the chat continues from. held says the messages waiting
-- in its inbox are kept back until the owner delivers them. sequence is the
-- number of the latest write that changed the chat.
--
-- A chat an agent started has a parent: the chat, run and tool call that
-- delegated to it. One started in the background owes that chat a report
-- when its first run ends, and reported says it has been given.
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

-- A list shows chats newest change first, the top-level ones or one chat's
-- children.
CREATE INDEX chats_parent_sequence ON chats (parent, sequence);

-- snapshot names the state of the chat's folder right after the tool whose
-- result the entry is, and is empty on every other entry. role is the
-- message's, kept beside the body so a transcript can be outlined without
-- reading the bodies.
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

-- before and after name the state of the chat's folder when the run was
-- claimed and when it ended. A run no engine claimed has neither. changes is
-- the run's change card as JSON, made from the edit records of its own tool
-- results, and empty while it has none.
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

-- A message waiting to be delivered. It keeps its id when it lands as an
-- entry. source is the chat that sent it when it is a report from one an
-- agent started, and absent when the owner sent it. files is JSON: the files
-- sent with it, which land as its file parts, or null when it has none.
CREATE TABLE inbox (
	position INTEGER PRIMARY KEY,
	id TEXT NOT NULL UNIQUE,
	chat TEXT NOT NULL REFERENCES chats (id),
	delivery TEXT NOT NULL CHECK (delivery IN ('steer', 'queue')),
	text TEXT NOT NULL,
	source TEXT REFERENCES chats (id),
	files TEXT NOT NULL
) STRICT;

-- A question a run is waiting on the owner to answer. The row is there
-- while the question is open.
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

-- A message the owner took out of the inbox before it was delivered. Its id
-- stays taken, so the same message sent again changes nothing. files is as
-- inbox has it.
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
