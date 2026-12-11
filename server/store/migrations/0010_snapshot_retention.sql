-- Maintenance reads edits only from entries inside the snapshot retention window.
DROP INDEX entries_with_edits;
CREATE INDEX entries_with_edits_at ON entries (at) WHERE json_type(body, '$.edits') IS NOT NULL;

-- A tool result cut short names the file holding its whole output as its second part.
CREATE INDEX entries_with_outputs ON entries (id) WHERE role = 'tool' AND body ->> '$.parts[1].type' = 'file';
