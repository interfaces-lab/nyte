DROP INDEX chats_pinned;
CREATE INDEX chats_roots_pinned ON chats (archived, pinned, sequence DESC, id DESC) WHERE parent IS NULL;
