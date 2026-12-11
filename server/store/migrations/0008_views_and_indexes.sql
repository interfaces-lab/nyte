DELETE FROM settings WHERE name IN ('project_chats', 'projects');

DROP INDEX chats_roots;
DROP INDEX chats_parent_sequence;
DROP INDEX entries_chat_sequence;
DROP INDEX entries_run;
DROP INDEX runs_chat_sequence;

CREATE VIEW chat_rows AS
SELECT
	chats.id,
	chats.title,
	chats.folder,
	chats.parent,
	chats.updated_at,
	chats.sequence,
	CAST(coalesce((SELECT runs.status FROM runs WHERE runs.chat = chats.id ORDER BY runs.id DESC LIMIT 1), '') AS TEXT) AS status,
	(SELECT count(*) FROM inbox WHERE inbox.chat = chats.id) AS waiting,
	chats.archived,
	CAST(
		EXISTS (SELECT 1 FROM entries WHERE entries.chat = chats.id AND entries.sequence > chats.read_through AND coalesce(entries.body ->> '$.role', '') != 'user')
		OR EXISTS (SELECT 1 FROM runs WHERE runs.chat = chats.id AND runs.sequence > chats.read_through AND runs.status IN ('completed', 'failed', 'stopped'))
	AS INTEGER) AS unread
FROM chats;

CREATE VIEW entry_outlines AS
SELECT id, chat, parent, run, number, coalesce(body ->> '$.role', '') AS role FROM entries;

CREATE INDEX chats_roots_ordered ON chats (archived, sequence DESC, id DESC) WHERE parent IS NULL;
CREATE INDEX chats_parent_ordered ON chats (parent, sequence DESC, id DESC);
CREATE INDEX entries_outline_by_id ON entries (id, chat, parent, run, number, coalesce(body ->> '$.role', ''));
CREATE INDEX entries_chat_outline ON entries (chat, number, id, parent, run, coalesce(body ->> '$.role', ''));
CREATE INDEX entries_chat_role_outline ON entries (chat, coalesce(body ->> '$.role', ''), number, id, parent, run);
CREATE INDEX entries_run_number ON entries (run, number);
CREATE INDEX entries_chat_seq_role ON entries (chat, sequence, coalesce(body ->> '$.role', ''));
CREATE INDEX entries_outcome ON entries (chat, id, coalesce(body ->> '$.outcome', ''));
CREATE INDEX runs_chat_id ON runs (chat, id DESC, status);
CREATE INDEX runs_chat_seq_status ON runs (chat, sequence, status);
CREATE INDEX runs_compact ON runs (json_extract(compact, '$.id'), id DESC) WHERE compact != '';
