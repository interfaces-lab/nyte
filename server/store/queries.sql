-- name: ServerID :one
SELECT id FROM server;

-- name: InsertServer :exec
INSERT INTO server (one, id, sequence) VALUES (1, sqlc.arg(id), 0);

-- name: BumpSequence :one
UPDATE server SET sequence = sequence + 1 RETURNING sequence;

-- name: LatestSequence :one
SELECT sequence FROM server;

-- name: InsertChat :exec
INSERT INTO chats (id, title, folder, provider, model, thinking, parent, parent_run, parent_call, background, created_at, updated_at)
VALUES (
	sqlc.arg(id), sqlc.arg(title), sqlc.arg(folder),
	sqlc.arg(provider), sqlc.arg(model), sqlc.arg(thinking),
	sqlc.narg(parent), sqlc.narg(parent_run), sqlc.arg(parent_call), sqlc.arg(background),
	sqlc.arg(created_at), sqlc.arg(created_at)
);

-- name: ChildrenOfRun :many
SELECT * FROM chats WHERE parent_run = sqlc.arg(run) ORDER BY id;

-- name: SetReported :exec
UPDATE chats SET reported = 1 WHERE id = sqlc.arg(id);

-- name: GetChat :one
SELECT * FROM chats WHERE id = sqlc.arg(id);

-- name: ChangedChats :many
SELECT * FROM chats WHERE sequence > sqlc.arg(after) ORDER BY id DESC;

-- name: TouchChat :exec
UPDATE chats SET sequence = sqlc.arg(sequence), updated_at = sqlc.arg(updated_at) WHERE id = sqlc.arg(id);

-- name: SetChatModel :exec
UPDATE chats SET provider = sqlc.arg(provider), model = sqlc.arg(model) WHERE id = sqlc.arg(id);

-- name: SetChatThinking :exec
UPDATE chats SET thinking = sqlc.arg(thinking) WHERE id = sqlc.arg(id);

-- name: GetSetting :one
SELECT value FROM settings WHERE name = sqlc.arg(name);

-- name: PutSetting :exec
INSERT INTO settings (name, value) VALUES (sqlc.arg(name), sqlc.arg(value))
ON CONFLICT (name) DO UPDATE SET value = excluded.value;

-- name: GetBlob :one
SELECT value, version FROM blobs WHERE name = sqlc.arg(name);

-- name: PutBlob :exec
INSERT INTO blobs (name, value, version) VALUES (sqlc.arg(name), sqlc.arg(value), sqlc.arg(version))
ON CONFLICT (name) DO UPDATE SET value = excluded.value, version = excluded.version;

-- name: DeleteBlob :exec
DELETE FROM blobs WHERE name = sqlc.arg(name);

-- name: RenameChat :exec
UPDATE chats SET title = sqlc.arg(title) WHERE id = sqlc.arg(id);

-- name: MoveHead :exec
UPDATE chats SET head = sqlc.arg(head) WHERE id = sqlc.arg(id);

-- name: SetHeld :exec
UPDATE chats SET held = sqlc.arg(held) WHERE id = sqlc.arg(id);

-- name: InsertEntry :one
INSERT INTO entries (id, chat, parent, at, body, snapshot, number, sequence, run)
VALUES (
	sqlc.arg(id),
	sqlc.arg(chat),
	sqlc.narg(parent),
	sqlc.arg(at),
	sqlc.arg(body),
	sqlc.arg(snapshot),
	(SELECT coalesce(max(earlier.number), 0) + 1 FROM entries AS earlier WHERE earlier.chat = sqlc.arg(chat)),
	sqlc.arg(sequence),
	sqlc.arg(run)
)
RETURNING number;

-- name: LookupEntry :one
SELECT * FROM entries WHERE id = sqlc.arg(id);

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
SELECT entries.*
FROM path
JOIN entries ON entries.id = path.id
ORDER BY path.depth DESC;

-- name: EntriesAfter :many
SELECT * FROM entries WHERE chat = sqlc.arg(chat) AND sequence > sqlc.arg(after) ORDER BY number;

-- name: RunEntries :many
SELECT * FROM entries WHERE run = sqlc.arg(run) ORDER BY number;

-- name: InsertRun :exec
INSERT INTO runs (id, chat, input, status, created_at, sequence)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), 'queued', sqlc.arg(created_at), sqlc.arg(sequence));

-- name: GetRun :one
SELECT * FROM runs WHERE id = sqlc.arg(id);

-- name: LiveRun :one
SELECT * FROM runs WHERE chat = sqlc.arg(chat) AND status IN ('queued', 'running', 'stopping');

-- name: LatestRun :one
SELECT * FROM runs WHERE chat = sqlc.arg(chat) ORDER BY id DESC LIMIT 1;

-- name: OldestQueuedRun :one
SELECT * FROM runs WHERE status = 'queued' ORDER BY id LIMIT 1;

-- name: UnfinishedRuns :many
SELECT * FROM runs WHERE status IN ('running', 'stopping') ORDER BY id;

-- name: ChangedRuns :many
SELECT * FROM runs WHERE chat = sqlc.arg(chat) AND sequence > sqlc.arg(after) ORDER BY id;

-- name: SetRunStatus :exec
UPDATE runs SET status = sqlc.arg(status), error = sqlc.arg(reason), ended_at = sqlc.arg(ended_at), sequence = sqlc.arg(sequence)
WHERE id = sqlc.arg(id);

-- name: SetRunBefore :exec
UPDATE runs SET before = sqlc.arg(before), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: SetRunAfter :exec
UPDATE runs SET after = sqlc.arg(after), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: SetRunChanges :exec
UPDATE runs SET changes = sqlc.arg(changes), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: Enqueue :exec
INSERT INTO inbox (id, chat, delivery, text, source, files)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(delivery), sqlc.arg(text), sqlc.narg(source), sqlc.arg(files));

-- name: InsertQuestion :exec
INSERT INTO questions (id, chat, run, call, text, options)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(run), sqlc.arg(call), sqlc.arg(text), sqlc.arg(options));

-- name: Questions :many
SELECT * FROM questions WHERE chat = sqlc.arg(chat) ORDER BY position;

-- name: DeleteQuestion :execrows
DELETE FROM questions WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id);

-- name: DeleteRunQuestions :exec
DELETE FROM questions WHERE run = sqlc.arg(run);

-- name: Waiting :one
SELECT * FROM inbox WHERE id = sqlc.arg(id);

-- name: Inbox :many
SELECT * FROM inbox WHERE chat = sqlc.arg(chat) ORDER BY position;

-- name: Dequeue :execrows
DELETE FROM inbox WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id);

-- name: InsertTerminal :exec
INSERT INTO terminals (id, chat, folder, command, columns, rows, pid, started_at, status)
VALUES (sqlc.arg(id), sqlc.narg(chat), sqlc.arg(folder), sqlc.arg(command), sqlc.arg(columns), sqlc.arg(rows), sqlc.arg(pid), sqlc.arg(started_at), 'running');

-- name: ExitTerminal :exec
UPDATE terminals SET status = 'exited', code = sqlc.arg(code) WHERE id = sqlc.arg(id) AND status = 'running';

-- name: ResizeTerminal :exec
UPDATE terminals SET columns = sqlc.arg(columns), rows = sqlc.arg(rows) WHERE id = sqlc.arg(id);

-- name: DeleteTerminal :exec
DELETE FROM terminals WHERE id = sqlc.arg(id) AND status != 'running';

-- name: LoseTerminals :exec
UPDATE terminals SET status = 'lost' WHERE status = 'running';

-- name: Terminals :many
SELECT * FROM terminals ORDER BY id;
