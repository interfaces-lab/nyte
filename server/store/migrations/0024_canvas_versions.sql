-- A canvas keeps every version an agent drew of it, numbered from 1. Each
-- version is shown at the tool call that drew it and keeps the state the
-- owner left in it, such as a slider's value, as JSON.
--
-- A canvas drawn before keeps only its last draw, at the call that first drew
-- it, as its version 1.
CREATE TABLE canvas_versions (
	chat TEXT NOT NULL REFERENCES chats (id),
	canvas TEXT NOT NULL,
	version INTEGER NOT NULL,
	call TEXT NOT NULL,
	title TEXT NOT NULL,
	code TEXT NOT NULL,
	runtime INTEGER NOT NULL,
	height INTEGER NOT NULL,
	state TEXT,
	PRIMARY KEY (chat, canvas, version)
) STRICT;

INSERT INTO canvas_versions (chat, canvas, version, call, title, code, runtime, height, state)
SELECT chat, id, 1, call, title, code, runtime, height, NULL FROM canvases;

DROP TABLE canvases;
