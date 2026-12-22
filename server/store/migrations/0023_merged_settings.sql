UPDATE settings SET value = json_remove(
	CASE WHEN value -> '$."agents.keep_awake"' = 'false'
		THEN json_set(value, '$."agents.sleep"', 'pause')
		ELSE value
	END,
	'$."agents.keep_awake"', '$."agents.pause_on_sleep"'
)
WHERE name = 'settings';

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

UPDATE settings SET value = json_remove(value, '$."terminal.theme"')
WHERE name = 'settings';
