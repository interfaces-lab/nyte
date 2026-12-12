-- tools names the tool kinds a chat's runs may use, as a JSON array, and is
-- empty for a chat that may use every kind. A side chat, and the chats its
-- agents started, could only read before, so they keep the kinds that read.
ALTER TABLE chats ADD COLUMN tools TEXT NOT NULL DEFAULT '';

WITH RECURSIVE reading(id) AS (
	SELECT chats.id FROM chats WHERE chats.side != ''
	UNION
	SELECT chats.id FROM chats JOIN reading ON chats.parent = reading.id
)
UPDATE chats SET tools = '["delegate","fetch","list","read","render","script","search"]'
WHERE id IN (SELECT reading.id FROM reading);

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
	CAST(chats.side != '' AS INTEGER) AS side,
	chats.tools
FROM chats;
