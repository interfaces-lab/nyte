-- A trigger on the insert made SQLite keep a copy of every page an insert changes. insertEntry in store/tree.go adds the row.
DROP TRIGGER entry_files_added;
