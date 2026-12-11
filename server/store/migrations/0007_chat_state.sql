ALTER TABLE chats ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chats ADD COLUMN read_through INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chats ADD COLUMN marked_at INTEGER NOT NULL DEFAULT 0;
UPDATE chats SET read_through = sequence;
CREATE INDEX chats_marked_at ON chats (marked_at);
CREATE INDEX chats_roots ON chats (archived, sequence) WHERE parent IS NULL;

ALTER TABLE inbox ADD COLUMN place INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inbox ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
UPDATE inbox SET place = position;
CREATE INDEX inbox_source ON inbox (source);
CREATE INDEX inbox_place ON inbox (chat, place);

ALTER TABLE runs ADD COLUMN provider TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD COLUMN model TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD COLUMN copied INTEGER NOT NULL DEFAULT 0;
UPDATE runs SET
	provider = (SELECT chats.provider FROM chats WHERE chats.id = runs.chat),
	model = (SELECT chats.model FROM chats WHERE chats.id = runs.chat),
	copied = julianday(runs.created_at) < (SELECT julianday(chats.created_at) FROM chats WHERE chats.id = runs.chat);
CREATE INDEX runs_spent ON runs (created_at) WHERE usage != '' AND copied = 0;

CREATE INDEX entries_parent ON entries (parent);
CREATE INDEX runs_input ON runs (input);
CREATE INDEX chats_head ON chats (head);
CREATE INDEX withdrawn_chat ON withdrawn (chat);
CREATE INDEX terminals_chat ON terminals (chat);

CREATE TABLE deleted_chats (
	id TEXT PRIMARY KEY,
	sequence INTEGER NOT NULL
) STRICT;

CREATE INDEX deleted_chats_sequence ON deleted_chats (sequence);
