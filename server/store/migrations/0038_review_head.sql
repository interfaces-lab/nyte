-- The commit HEAD was at when a file's base was last worked out. Empty in the rows there are, which take the next one they see.
ALTER TABLE review_files ADD COLUMN head TEXT NOT NULL DEFAULT '';
