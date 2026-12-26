-- The entries that carry a file. The IDs come out of the old index alone, so no entry's body is read.
CREATE TABLE entry_files (
	entry TEXT PRIMARY KEY
) STRICT, WITHOUT ROWID;
INSERT INTO entry_files SELECT id FROM entries INDEXED BY entries_with_files WHERE role IN ('user', 'tool') AND instr(body, '"type":"file"') > 0;
DROP INDEX entries_with_files;
CREATE TRIGGER entry_files_added AFTER INSERT ON entries WHEN NEW.role IN ('user', 'tool') AND instr(NEW.body, '"type":"file"') > 0 BEGIN
	INSERT INTO entry_files (entry) VALUES (NEW.id);
END;
CREATE TRIGGER entry_files_deleted AFTER DELETE ON entries BEGIN
	DELETE FROM entry_files WHERE entry = OLD.id;
END;
