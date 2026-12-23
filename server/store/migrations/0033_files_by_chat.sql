-- A file sent to a chat is looked up from the chat's newest message back.
DROP INDEX entries_with_files;
CREATE INDEX entries_with_files ON entries (chat, number) WHERE role IN ('user', 'tool') AND instr(body, '"type":"file"') > 0;
