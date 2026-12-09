-- name: ServerID :one
SELECT id FROM server;

-- name: InsertServer :exec
INSERT INTO server (one, id, sequence) VALUES (1, sqlc.arg(id), 0);

-- name: BumpSequence :one
UPDATE server SET sequence = sequence + 1 RETURNING sequence;

-- name: LatestSequence :one
SELECT sequence FROM server;

-- name: InsertChat :exec
INSERT INTO chats (id, title, folder, provider, model, thinking, parent, parent_run, parent_call, background, fork, created_at, updated_at)
VALUES (
	sqlc.arg(id), sqlc.arg(title), sqlc.arg(folder),
	sqlc.arg(provider), sqlc.arg(model), sqlc.arg(thinking),
	sqlc.narg(parent), sqlc.narg(parent_run), sqlc.arg(parent_call), sqlc.arg(background),
	sqlc.arg(fork), sqlc.arg(created_at), sqlc.arg(created_at)
);

-- name: ChildrenOfRun :many
SELECT * FROM chats WHERE parent_run = sqlc.arg(run) ORDER BY id;

-- name: SetReported :exec
UPDATE chats SET reported = 1 WHERE id = sqlc.arg(id);

-- name: SetParent :exec
UPDATE chats SET parent_run = sqlc.arg(parent_run), parent_call = sqlc.arg(parent_call), background = sqlc.arg(background), reported = sqlc.arg(reported)
WHERE id = sqlc.arg(id);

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
INSERT INTO runs (id, chat, input, status, created_at, sequence, compact)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), 'queued', sqlc.arg(created_at), sqlc.arg(sequence), sqlc.arg(compact));

-- name: CopyRun :exec
INSERT INTO runs (id, chat, input, status, error, created_at, ended_at, before, after, changes, usage, compact, external, sequence)
SELECT
	sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), runs.status, runs.error, runs.created_at, runs.ended_at,
	runs.before, runs.after, runs.changes, runs.usage, '', runs.external, sqlc.arg(sequence)
FROM runs
WHERE runs.id = sqlc.arg(original);

-- name: InsertRunningRun :exec
INSERT INTO runs (id, chat, input, status, created_at, sequence, compact, external)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), 'running', sqlc.arg(created_at), sqlc.arg(sequence), '', 1);

-- name: CompactionRun :one
SELECT * FROM runs WHERE compact != '' AND json_extract(compact, '$.id') = CAST(sqlc.arg(entry) AS TEXT) ORDER BY id DESC LIMIT 1;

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

-- name: SetRunUsage :exec
UPDATE runs SET usage = sqlc.arg(usage), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: SetRunExternal :exec
UPDATE runs SET external = 1 WHERE id = sqlc.arg(id);

-- name: Enqueue :exec
INSERT INTO inbox (id, chat, delivery, text, source, files)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(delivery), sqlc.arg(text), sqlc.narg(source), sqlc.arg(files));

-- name: Waiting :one
SELECT * FROM inbox WHERE id = sqlc.arg(id);

-- name: Inbox :many
SELECT * FROM inbox WHERE chat = sqlc.arg(chat) ORDER BY position;

-- name: Dequeue :execrows
DELETE FROM inbox WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id);

-- name: Withdraw :exec
INSERT INTO withdrawn (id, chat, text, files)
SELECT inbox.id, inbox.chat, inbox.text, inbox.files FROM inbox WHERE inbox.chat = sqlc.arg(chat) AND inbox.id = sqlc.arg(id);

-- name: Withdrawn :one
SELECT * FROM withdrawn WHERE id = sqlc.arg(id);

-- name: Outline :many
WITH RECURSIVE path (id, parent, depth) AS (
	SELECT entries.id, entries.parent, 0
	FROM entries
	WHERE entries.chat = sqlc.arg(chat) AND entries.id = sqlc.arg(tip)
	UNION ALL
	SELECT entries.id, entries.parent, path.depth + 1
	FROM entries
	JOIN path ON entries.id = path.parent
)
SELECT entries.id, entries.parent, entries.run, entries.number, entries.role
FROM path
JOIN entries ON entries.id = path.id
ORDER BY path.depth DESC;

-- name: EntriesByID :many
SELECT * FROM entries WHERE chat = sqlc.arg(chat) AND id IN (sqlc.slice(ids)) ORDER BY number;

-- name: ChatOutline :many
SELECT id, parent, run, number, role FROM entries WHERE chat = sqlc.arg(chat) ORDER BY number;

-- name: RootRows :many
SELECT chats.id, chats.title, chats.folder, chats.parent, chats.updated_at, chats.sequence,
	CAST(coalesce((SELECT runs.status FROM runs WHERE runs.chat = chats.id ORDER BY runs.id DESC LIMIT 1), '') AS TEXT) AS status,
	(SELECT count(*) FROM inbox WHERE inbox.chat = chats.id) AS waiting
FROM chats
WHERE chats.parent IS NULL AND (chats.sequence < sqlc.arg(before) OR (chats.sequence = sqlc.arg(before) AND chats.id < CAST(sqlc.arg(before_id) AS TEXT)))
ORDER BY chats.sequence DESC, chats.id DESC
LIMIT sqlc.arg(count);

-- name: ChildRows :many
SELECT chats.id, chats.title, chats.folder, chats.parent, chats.updated_at, chats.sequence,
	CAST(coalesce((SELECT runs.status FROM runs WHERE runs.chat = chats.id ORDER BY runs.id DESC LIMIT 1), '') AS TEXT) AS status,
	(SELECT count(*) FROM inbox WHERE inbox.chat = chats.id) AS waiting
FROM chats
WHERE chats.parent = sqlc.arg(parent) AND (chats.sequence < sqlc.arg(before) OR (chats.sequence = sqlc.arg(before) AND chats.id < CAST(sqlc.arg(before_id) AS TEXT)))
ORDER BY chats.sequence DESC, chats.id DESC
LIMIT sqlc.arg(count);

-- name: BusyChildRows :many
SELECT chats.id, chats.title, chats.folder, chats.parent, chats.updated_at, chats.sequence,
	CAST(coalesce((SELECT runs.status FROM runs WHERE runs.chat = chats.id ORDER BY runs.id DESC LIMIT 1), '') AS TEXT) AS status,
	(SELECT count(*) FROM inbox WHERE inbox.chat = chats.id) AS waiting
FROM chats
WHERE chats.parent IS NOT NULL
	AND EXISTS (SELECT 1 FROM runs WHERE runs.chat = chats.id AND runs.status IN ('queued', 'running', 'stopping'))
ORDER BY chats.sequence DESC, chats.id DESC;

-- name: ChangedRows :many
SELECT chats.id, chats.title, chats.folder, chats.parent, chats.updated_at, chats.sequence,
	CAST(coalesce((SELECT runs.status FROM runs WHERE runs.chat = chats.id ORDER BY runs.id DESC LIMIT 1), '') AS TEXT) AS status,
	(SELECT count(*) FROM inbox WHERE inbox.chat = chats.id) AS waiting
FROM chats
WHERE chats.sequence > sqlc.arg(after)
ORDER BY chats.sequence DESC, chats.id DESC;

-- name: UserOutline :many
SELECT id, parent, run, number, role FROM entries WHERE chat = sqlc.arg(chat) AND role = 'user' ORDER BY number;

-- name: RunTips :many
SELECT run, CAST(max(number) AS INTEGER) AS number FROM entries WHERE run IN (sqlc.slice(runs)) GROUP BY run;

-- name: Outcomes :many
SELECT id, CAST(coalesce(body ->> '$.outcome', '') AS TEXT) AS outcome FROM entries WHERE chat = sqlc.arg(chat) AND id IN (sqlc.slice(ids));
-- name: InsertTerminal :exec
INSERT INTO terminals (id, chat, folder, command, columns, rows, pid, started_at, status)
VALUES (sqlc.arg(id), sqlc.narg(chat), sqlc.arg(folder), sqlc.arg(command), sqlc.arg(columns), sqlc.arg(rows), sqlc.arg(pid), sqlc.arg(started_at), 'running');

-- name: ExitTerminal :exec
UPDATE terminals SET status = 'exited', code = sqlc.arg(code), resume = NULL, resume_dir = NULL WHERE id = sqlc.arg(id) AND status = 'running';

-- name: ResizeTerminal :exec
UPDATE terminals SET columns = sqlc.arg(columns), rows = sqlc.arg(rows) WHERE id = sqlc.arg(id);

-- name: SetTerminalResume :exec
UPDATE terminals SET resume = sqlc.narg(resume), resume_dir = sqlc.narg(resume_dir) WHERE id = sqlc.arg(id) AND status = 'running';

-- name: RelaunchTerminal :exec
UPDATE terminals SET status = 'running', code = NULL, command = '', pid = sqlc.arg(pid), started_at = sqlc.arg(started_at) WHERE id = sqlc.arg(id) AND status = 'lost';

-- name: DeleteTerminal :exec
DELETE FROM terminals WHERE id = sqlc.arg(id);

-- name: LoseTerminals :exec
UPDATE terminals SET status = 'lost' WHERE status = 'running';

-- name: Terminals :many
SELECT * FROM terminals ORDER BY id;
