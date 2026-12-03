CREATE TABLE inbox (
	id TEXT PRIMARY KEY,
	chat TEXT NOT NULL,
	position INTEGER NOT NULL,
	delivery TEXT NOT NULL CHECK (delivery IN ('steer', 'queue', 'attach')),
	text TEXT NOT NULL
) STRICT;

CREATE INDEX inbox_chat_position ON inbox (chat, position);
