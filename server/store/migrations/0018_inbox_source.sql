-- What a waiting message is besides the owner's words, kept until it lands:
-- how the subagent run that wrote a report ended, empty on any other message,
-- and on the owner's late answer, what was asked. A message that answers
-- nothing has no question.
ALTER TABLE inbox ADD COLUMN ended TEXT NOT NULL DEFAULT '';
ALTER TABLE inbox ADD COLUMN question TEXT;
