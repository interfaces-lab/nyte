ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

DROP VIEW chat_rows;
CREATE VIEW chat_rows AS
SELECT
	chats.id,
	chats.title,
	chats.folder,
	chats.parent,
	chats.created_at,
	chats.updated_at,
	chats.pinned,
	chats.sequence,
	CAST(coalesce((SELECT runs.status FROM runs WHERE runs.chat = chats.id ORDER BY runs.id DESC LIMIT 1), '') AS TEXT) AS status,
	(SELECT count(*) FROM inbox WHERE inbox.chat = chats.id) AS waiting,
	chats.archived,
	CAST(
		EXISTS (SELECT 1 FROM entries WHERE entries.chat = chats.id AND entries.sequence > chats.read_through AND coalesce(entries.body ->> '$.role', '') != 'user')
		OR EXISTS (SELECT 1 FROM runs WHERE runs.chat = chats.id AND runs.sequence > chats.read_through AND runs.status IN ('completed', 'failed', 'stopped'))
	AS INTEGER) AS unread
FROM chats;

-- Maintenance only needs to open entries that can carry files or edits.
CREATE INDEX entries_with_edits ON entries (id) WHERE json_type(body, '$.edits') IS NOT NULL;
CREATE INDEX entries_with_user_messages ON entries (id) WHERE role = 'user';
CREATE INDEX chats_pinned ON chats (sequence DESC, id DESC) WHERE parent IS NULL AND archived = 0 AND pinned = 1;
