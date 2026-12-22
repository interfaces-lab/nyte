-- A chat in a linked work tree keeps the matching folder in the repository's
-- main checkout, so it stays with its project once the work tree is gone.
ALTER TABLE chats ADD COLUMN project_folder TEXT NOT NULL DEFAULT '';

DROP VIEW chat_rows;
CREATE VIEW chat_rows AS
SELECT
	chats.id,
	chats.title,
	chats.folder,
	chats.project_folder,
	chats.parent,
	chats.created_at,
	chats.updated_at,
	chats.pinned,
	chats.sequence,
	CAST(coalesce(latest.status, '') AS TEXT) AS status,
	(SELECT count(*) FROM inbox WHERE inbox.chat = chats.id) AS waiting,
	chats.archived,
	CAST(
		EXISTS (SELECT 1 FROM entries WHERE entries.chat = chats.id AND entries.sequence > chats.read_through AND coalesce(entries.body ->> '$.role', '') != 'user')
		OR EXISTS (SELECT 1 FROM runs WHERE runs.chat = chats.id AND runs.sequence > chats.read_through AND runs.status IN ('completed', 'failed', 'stopped'))
	AS INTEGER) AS unread,
	CAST(chats.side != '' AS INTEGER) AS side,
	chats.tools,
	chats.provider,
	chats.model,
	CAST(coalesce(latest.created_at, '') AS TEXT) AS run_created_at,
	CAST(coalesce(latest.error, '') AS TEXT) AS error,
	CAST(coalesce(latest.failure, '') AS TEXT) AS failure
FROM chats
LEFT JOIN runs AS latest ON latest.id = (SELECT runs.id FROM runs WHERE runs.chat = chats.id ORDER BY runs.id DESC LIMIT 1)
WHERE NOT EXISTS (SELECT 1 FROM deleted_chats WHERE deleted_chats.id = chats.id);
