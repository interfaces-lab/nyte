DROP INDEX entries_with_outputs;
CREATE INDEX entries_with_files ON entries (id) WHERE role IN ('user', 'tool') AND instr(body, '"type":"file"') > 0;
