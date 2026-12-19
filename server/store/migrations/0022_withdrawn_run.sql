ALTER TABLE withdrawn ADD COLUMN run TEXT NOT NULL DEFAULT '';
CREATE INDEX withdrawn_run ON withdrawn (run);
