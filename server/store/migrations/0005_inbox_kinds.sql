ALTER TABLE inbox ADD COLUMN kind TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'edit', 'move'));

ALTER TABLE inbox ADD COLUMN target TEXT REFERENCES entries (id);
