CREATE TABLE waiting (
	id TEXT PRIMARY KEY,
	chat TEXT NOT NULL,
	position INTEGER NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('message', 'edit', 'move')),
	delivery TEXT NOT NULL CHECK (delivery IN ('', 'steer', 'queue', 'attach')),
	text TEXT NOT NULL,
	target TEXT REFERENCES entries (id),
	CHECK ((kind = 'message') = (delivery <> '')),
	CHECK ((kind = 'message') = (target IS NULL))
) STRICT;

INSERT INTO waiting (id, chat, position, kind, delivery, text, target)
SELECT id, chat, position, kind, CASE kind WHEN 'message' THEN delivery ELSE '' END, text, target FROM inbox;

DROP TABLE inbox;

ALTER TABLE waiting RENAME TO inbox;

CREATE INDEX inbox_chat_position ON inbox (chat, position);
