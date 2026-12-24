-- What the server found in the folder after the run ended, as JSON; empty on a run it checked nothing after.
ALTER TABLE runs ADD COLUMN observation TEXT NOT NULL DEFAULT '';
