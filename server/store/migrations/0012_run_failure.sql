-- What kind of failure ended a failed run, as the engine that ran it classed
-- its error, so a client can offer the recovery that fits: empty when the
-- engine gave no class, or the run didn't fail.
ALTER TABLE runs ADD COLUMN failure TEXT NOT NULL DEFAULT '';
