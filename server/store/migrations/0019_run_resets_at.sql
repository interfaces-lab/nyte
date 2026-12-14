-- When the provider said its quota resets, for a run that failed on quota and
-- whose engine was told: empty otherwise.
ALTER TABLE runs ADD COLUMN resets_at TEXT NOT NULL DEFAULT '';
