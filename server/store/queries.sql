-- name: GetRecord :one
SELECT value FROM records WHERE key = sqlc.arg(key);

-- name: InsertRecord :exec
INSERT INTO records (key, value) VALUES (sqlc.arg(key), sqlc.arg(value));

-- name: ListRecords :many
SELECT value FROM records WHERE key > sqlc.arg(low) AND key < sqlc.arg(high) ORDER BY key DESC LIMIT sqlc.arg(limit);

-- name: BumpSequence :one
UPDATE sequence SET latest = latest + 1 RETURNING latest;

-- name: LatestSequence :one
SELECT latest FROM sequence;

-- name: PutContent :exec
INSERT OR IGNORE INTO contents (hash, body) VALUES (sqlc.arg(hash), sqlc.arg(body));

-- name: InsertEntry :one
INSERT INTO entries (id, chat, parent, at, content, number, sequence, run)
VALUES (
	sqlc.arg(id),
	sqlc.arg(chat),
	sqlc.narg(parent),
	sqlc.arg(at),
	sqlc.arg(content),
	(SELECT coalesce(max(earlier.number), 0) + 1 FROM entries AS earlier WHERE earlier.chat = sqlc.arg(chat)),
	sqlc.arg(sequence),
	sqlc.arg(run)
)
RETURNING number;

-- name: LookupEntry :one
SELECT entries.id, entries.parent, entries.at, entries.number, entries.run, contents.body
FROM entries
JOIN contents ON contents.hash = entries.content
WHERE entries.chat = sqlc.arg(chat) AND entries.id = sqlc.arg(id);

-- name: Path :many
WITH RECURSIVE path (id, parent, depth) AS (
	SELECT entries.id, entries.parent, 0
	FROM entries
	WHERE entries.chat = sqlc.arg(chat) AND entries.id = sqlc.arg(tip)
	UNION ALL
	SELECT entries.id, entries.parent, path.depth + 1
	FROM entries
	JOIN path ON entries.id = path.parent
)
SELECT entries.id, entries.parent, entries.at, entries.number, entries.run, contents.body
FROM path
JOIN entries ON entries.id = path.id
JOIN contents ON contents.hash = entries.content
ORDER BY path.depth DESC;

-- name: EntriesAfter :many
SELECT entries.id, entries.parent, entries.at, entries.number, entries.run, contents.body
FROM entries
JOIN contents ON contents.hash = entries.content
WHERE entries.chat = sqlc.arg(chat) AND entries.sequence > sqlc.arg(after)
ORDER BY entries.number;

-- name: RunEntries :many
SELECT entries.id, entries.parent, entries.at, entries.number, entries.run, contents.body
FROM entries
JOIN contents ON contents.hash = entries.content
WHERE entries.run = sqlc.arg(run)
ORDER BY entries.number;

-- name: Head :one
SELECT tip FROM heads WHERE chat = sqlc.arg(chat);

-- name: MoveHead :exec
INSERT INTO heads (chat, tip) VALUES (sqlc.arg(chat), sqlc.arg(tip))
ON CONFLICT (chat) DO UPDATE SET tip = excluded.tip;

-- name: Held :one
SELECT held FROM heads WHERE chat = sqlc.arg(chat);

-- name: SetHeld :exec
UPDATE heads SET held = sqlc.arg(held) WHERE chat = sqlc.arg(chat);

-- name: InsertRun :exec
INSERT INTO runs (id, chat, input, tip, status, sequence)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), sqlc.arg(input), 'queued', sqlc.arg(sequence));

-- name: GetRun :one
SELECT id, chat, input, tip, status, error, sequence, ending FROM runs WHERE id = sqlc.arg(id);

-- name: LiveRun :one
SELECT id, chat, input, tip, status, error, sequence, ending FROM runs WHERE chat = sqlc.arg(chat) AND status IN ('queued', 'running');

-- name: OldestQueuedRun :one
SELECT id, chat, input, tip, status, error, sequence, ending FROM runs WHERE status = 'queued' ORDER BY id LIMIT 1;

-- name: RunningRuns :many
SELECT id, chat, input, tip, status, error, sequence, ending FROM runs WHERE status = 'running' ORDER BY id;

-- name: ChangedRuns :many
SELECT id, chat, input, tip, status, error, sequence, ending FROM runs
WHERE chat = sqlc.arg(chat) AND sequence > sqlc.arg(after)
ORDER BY id;

-- name: StartRun :execrows
UPDATE runs SET status = 'running', sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id) AND status = 'queued';

-- name: AdvanceRun :execrows
UPDATE runs SET tip = sqlc.arg(tip), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id) AND status = 'running';

-- name: MarkEnding :execrows
UPDATE runs SET ending = sqlc.arg(ending), error = sqlc.arg(reason), sequence = sqlc.arg(sequence)
WHERE id = sqlc.arg(id) AND status = 'running' AND ending = '';

-- name: EndRun :execrows
UPDATE runs SET status = sqlc.arg(status), error = sqlc.arg(reason), ending = '', sequence = sqlc.arg(sequence)
WHERE id = sqlc.arg(id) AND status IN ('queued', 'running');

-- name: StartCall :exec
INSERT INTO started_calls (run, call) VALUES (sqlc.arg(run), sqlc.arg(call));

-- name: FinishCall :exec
DELETE FROM started_calls WHERE run = sqlc.arg(run) AND call = sqlc.arg(call);

-- name: ForgetCalls :exec
DELETE FROM started_calls WHERE run = sqlc.arg(run);

-- name: StartedCalls :many
SELECT call FROM started_calls WHERE run = sqlc.arg(run) ORDER BY call;

-- name: Enqueue :exec
INSERT INTO inbox (id, chat, position, kind, delivery, text, target)
VALUES (
	sqlc.arg(id),
	sqlc.arg(chat),
	(SELECT coalesce(max(waiting.position), -1) + 1 FROM inbox AS waiting WHERE waiting.chat = sqlc.arg(chat)),
	sqlc.arg(kind),
	sqlc.arg(delivery),
	sqlc.arg(text),
	sqlc.narg(target)
);

-- name: EnqueueFirst :exec
INSERT INTO inbox (id, chat, position, kind, delivery, text, target)
VALUES (
	sqlc.arg(id),
	sqlc.arg(chat),
	(SELECT coalesce(min(waiting.position), 1) - 1 FROM inbox AS waiting WHERE waiting.chat = sqlc.arg(chat)),
	sqlc.arg(kind),
	sqlc.arg(delivery),
	sqlc.arg(text),
	sqlc.narg(target)
);

-- name: Inbox :many
SELECT id, kind, delivery, text, target FROM inbox WHERE chat = sqlc.arg(chat) ORDER BY position;

-- name: Dequeue :execrows
DELETE FROM inbox WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id);

-- name: Revise :execrows
UPDATE inbox SET text = sqlc.arg(text), delivery = sqlc.arg(delivery) WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id) AND kind = 'message';

-- name: Reposition :exec
UPDATE inbox SET position = sqlc.arg(position) WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id);
