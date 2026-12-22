-- The background job a waiting message reports the end of, as JSON; empty on any other message.
ALTER TABLE inbox ADD COLUMN job TEXT NOT NULL DEFAULT '';
