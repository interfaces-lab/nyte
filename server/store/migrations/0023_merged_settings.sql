-- The owner's settings live in one row, settings, as an object from each
-- setting's ID to the value they chose; a setting at its default has no key.
--
-- agents.keep_awake and agents.pause_on_sleep become agents.sleep. A Mac the
-- owner let sleep (keep_awake false) is pause; anything else is keep_awake,
-- the default. A sleep that happens anyway now always pauses the runs, so
-- pause_on_sleep has nothing left to say.
UPDATE settings SET value = json_remove(
	CASE WHEN value -> '$."agents.keep_awake"' = 'false'
		THEN json_set(value, '$."agents.sleep"', 'pause')
		ELSE value
	END,
	'$."agents.keep_awake"', '$."agents.pause_on_sleep"'
)
WHERE name = 'settings';

-- notifications.enabled, .waiting, .failed and .done become
-- notifications.when, the list of what the owner is notified of, in the
-- order of its choices: none when notifications were off, else each switch
-- on, by the owner or by its default (waiting and failed on, done off). A
-- list that is the default, waiting and failed, stays unset, and so does one
-- where the owner had set none of the four.
UPDATE settings SET value = json_set(value, '$."notifications.when"', json(
	CASE WHEN value -> '$."notifications.enabled"' = 'false' THEN '[]'
		ELSE '[' || rtrim(
			iif(coalesce(value -> '$."notifications.waiting"', 'true') = 'true', '"waiting",', '')
			|| iif(coalesce(value -> '$."notifications.failed"', 'true') = 'true', '"failed",', '')
			|| iif(coalesce(value -> '$."notifications.done"', 'false') = 'true', '"done",', ''),
			','
		) || ']'
	END
))
WHERE name = 'settings' AND coalesce(
	value -> '$."notifications.enabled"',
	value -> '$."notifications.waiting"',
	value -> '$."notifications.failed"',
	value -> '$."notifications.done"'
) IS NOT NULL;

UPDATE settings SET value = json_remove(value,
	'$."notifications.enabled"', '$."notifications.waiting"', '$."notifications.failed"', '$."notifications.done"'
)
WHERE name = 'settings';

UPDATE settings SET value = json_remove(value, '$."notifications.when"')
WHERE name = 'settings' AND value -> '$."notifications.when"' = '["waiting","failed"]';

-- terminal.theme left the server: the terminal follows the device's theme.
UPDATE settings SET value = json_remove(value, '$."terminal.theme"')
WHERE name = 'settings';
