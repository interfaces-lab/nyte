-- A side chat sits beside another chat, its parent, and reads what that chat
-- held when it opened: side keeps the parent and the entry its path ended at
-- then, as JSON, and is empty for every other chat.
ALTER TABLE chats ADD COLUMN side TEXT NOT NULL DEFAULT '';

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
	AS INTEGER) AS unread,
	CAST(chats.side != '' AS INTEGER) AS side
FROM chats;
