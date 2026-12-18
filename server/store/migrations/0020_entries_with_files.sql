-- Pruning uploads reads the files that messages and tool results name, at
-- any part. Bodies are JSON the server marshaled, so a file part always
-- carries "type":"file" as written here, and a text that quotes it is only
-- read for nothing. It replaces the index of files at the second part only.
DROP INDEX entries_with_outputs;
CREATE INDEX entries_with_files ON entries (id) WHERE role IN ('user', 'tool') AND instr(body, '"type":"file"') > 0;
