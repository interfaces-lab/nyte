UPDATE desks SET body = json_set(body, '$.benches', json((
	SELECT json_group_array(json(json_set(bench.value, '$.tabs', json((
		SELECT json_group_array(json(json_patch('{}', json_object(
			'id', tab.value ->> 'id',
			'kind', tab.value ->> 'kind',
			'slot', iif(tab.value ->> 'kind' IN ('editor', 'file'), 'editor', NULL),
			'refs', CASE tab.value ->> 'kind'
				WHEN 'terminal' THEN json_object('terminal', tab.value ->> 'terminal')
				WHEN 'canvas' THEN json_object('chat', tab.value ->> 'chat')
			END,
			'state', CASE tab.value ->> 'kind'
				WHEN 'terminal' THEN json_object('owner', tab.value ->> 'owner')
				WHEN 'changes' THEN json_object('scope', tab.value -> 'scope')
				WHEN 'file' THEN json_object('path', tab.value ->> 'path', 'preview', tab.value -> 'preview')
				WHEN 'browser' THEN json_object('url', tab.value ->> 'url', 'surface', tab.value ->> 'surface')
				WHEN 'canvas' THEN json_object('canvas', tab.value ->> 'canvas', 'version', tab.value -> 'version')
			END
		)))) FROM json_each(bench.value, '$.tabs') AS tab
	))))) FROM json_each(body, '$.benches') AS bench
)))
WHERE json_array_length(body, '$.benches') > 0;
