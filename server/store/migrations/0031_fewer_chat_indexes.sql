-- The server knows in memory which chats changed, so none is looked up by when.
DROP INDEX chats_sequence;
DROP INDEX chats_marked_at;
DROP INDEX deleted_chats_sequence;

DROP INDEX chats_roots_ordered;
DROP INDEX chats_parent_ordered;
CREATE INDEX chats_listed ON chats (parent, archived, sequence DESC, id DESC);
