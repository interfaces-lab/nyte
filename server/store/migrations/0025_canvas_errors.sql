-- A canvas version keeps what failed as it compiled or drew, such as a ui
-- island in a reply that didn't compile or threw in the owner's window.
ALTER TABLE canvas_versions ADD COLUMN error TEXT NOT NULL DEFAULT '';
