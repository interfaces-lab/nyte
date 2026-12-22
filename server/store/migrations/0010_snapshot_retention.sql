DROP INDEX entries_with_edits;
CREATE INDEX entries_with_edits_at ON entries (at) WHERE json_type(body, '$.edits') IS NOT NULL;

CREATE INDEX entries_with_outputs ON entries (id) WHERE role = 'tool' AND body ->> '$.parts[1].type' = 'file';
