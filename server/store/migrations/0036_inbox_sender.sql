-- The agent that sent a waiting message, as JSON; empty on any other message.
ALTER TABLE inbox ADD COLUMN sent_by TEXT NOT NULL DEFAULT '';
