CREATE TABLE sequence (
	one INTEGER PRIMARY KEY CHECK (one = 1),
	latest INTEGER NOT NULL
) STRICT;

INSERT INTO sequence (one, latest) VALUES (1, 0);

ALTER TABLE entries ADD COLUMN number INTEGER NOT NULL DEFAULT 0;

ALTER TABLE entries ADD COLUMN sequence INTEGER NOT NULL DEFAULT 0;

ALTER TABLE entries ADD COLUMN run TEXT REFERENCES runs (id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE numbered (
	entry INTEGER PRIMARY KEY,
	number INTEGER NOT NULL
) STRICT;

INSERT INTO numbered (entry, number)
SELECT rowid, row_number() OVER (PARTITION BY chat ORDER BY rowid) FROM entries;

UPDATE entries SET number = (SELECT numbered.number FROM numbered WHERE numbered.entry = entries.rowid);

DROP TABLE numbered;

CREATE UNIQUE INDEX entries_chat_number ON entries (chat, number);

CREATE INDEX entries_chat_sequence ON entries (chat, sequence);

CREATE INDEX entries_run ON entries (run);

ALTER TABLE runs ADD COLUMN sequence INTEGER NOT NULL DEFAULT 0;

ALTER TABLE runs ADD COLUMN ending TEXT NOT NULL DEFAULT '' CHECK (ending IN ('', 'stopped', 'failed'));

CREATE INDEX runs_chat_sequence ON runs (chat, sequence);
