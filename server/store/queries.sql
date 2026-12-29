-- INDEXED BY makes a query fail to prepare once its index is gone, where SQLite
-- would otherwise pick another and may read a whole chat for each row.

-- name: ServerID :one
SELECT id FROM server;

-- name: InsertServer :exec
INSERT INTO server (one, id, sequence) VALUES (1, sqlc.arg(id), 0);

-- name: LatestSequence :one
SELECT CAST(max(
	server.sequence,
	(SELECT coalesce(max(max(chats.sequence, chats.marked_at)), 0) FROM chats),
	(SELECT coalesce(max(deleted_chats.sequence), 0) FROM deleted_chats)
) AS INTEGER) AS sequence FROM server;

-- name: InsertChat :exec
INSERT INTO chats (id, title, folder, project_folder, provider, model, thinking, parent, parent_run, parent_call, background, fork, side, tools, created_at, updated_at)
VALUES (
	sqlc.arg(id), sqlc.arg(title), sqlc.arg(folder), sqlc.arg(project_folder),
	sqlc.arg(provider), sqlc.arg(model), sqlc.arg(thinking),
	sqlc.narg(parent), sqlc.narg(parent_run), sqlc.arg(parent_call), sqlc.arg(background),
	sqlc.arg(fork), sqlc.arg(side), sqlc.arg(tools), sqlc.arg(created_at), sqlc.arg(created_at)
);

-- name: ChildrenOfRun :many
SELECT * FROM chats WHERE parent_run = sqlc.arg(run) ORDER BY id;

-- name: SetReported :exec
UPDATE chats SET reported = 1 WHERE id = sqlc.arg(id);

-- name: SetParent :exec
UPDATE chats SET parent_run = sqlc.arg(parent_run), parent_call = sqlc.arg(parent_call), background = sqlc.arg(background), reported = sqlc.arg(reported)
WHERE id = sqlc.arg(id);

-- name: GetChat :one
SELECT * FROM chats WHERE chats.id = sqlc.arg(id) AND NOT EXISTS (SELECT 1 FROM deleted_chats WHERE deleted_chats.id = chats.id);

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

-- name: BlobsBetween :many
SELECT name, value FROM blobs WHERE name >= sqlc.arg(first) AND name < sqlc.arg(last) ORDER BY name;

-- name: RestartChat :exec
UPDATE chats SET title = sqlc.arg(title), folder = sqlc.arg(folder), project_folder = sqlc.arg(project_folder),
	provider = sqlc.arg(provider), model = sqlc.arg(model), thinking = sqlc.arg(thinking), tools = sqlc.arg(tools)
WHERE id = sqlc.arg(id);

-- name: HoldsMore :one
SELECT CAST(EXISTS (SELECT 1 FROM withdrawn WHERE withdrawn.chat = sqlc.arg(chat))
	OR EXISTS (SELECT 1 FROM chats WHERE chats.parent = sqlc.arg(chat)) AS BOOLEAN) AS more;

-- name: PinChat :exec
UPDATE chats SET pinned = sqlc.arg(pinned) WHERE id = sqlc.arg(id);

-- name: RenameChat :exec
UPDATE chats SET title = sqlc.arg(title) WHERE id = sqlc.arg(id);

-- name: ChatSequences :many
SELECT id, CAST(max(sequence, marked_at) AS INTEGER) AS sequence FROM chats;

-- name: MoveHead :exec
UPDATE chats SET head = sqlc.arg(head), sequence = sqlc.arg(sequence), updated_at = sqlc.arg(updated_at) WHERE id = sqlc.arg(id);

-- name: SetArchived :exec
UPDATE chats SET archived = sqlc.arg(archived) WHERE id = sqlc.arg(id);

-- name: SettleChat :exec
UPDATE chats SET settled = CAST(sqlc.arg(run) AS TEXT) WHERE id = sqlc.arg(id);

-- name: MarkRead :exec
UPDATE chats SET read_through = max(read_through, CAST(sqlc.arg(through) AS INTEGER)), marked_at = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: Subtree :many
WITH RECURSIVE subtree (id) AS (
	SELECT chats.id FROM chats WHERE chats.id = sqlc.arg(chat)
	UNION
	SELECT chats.id FROM chats JOIN subtree ON chats.parent = subtree.id
)
SELECT chats.id FROM chats WHERE chats.id IN (SELECT subtree.id FROM subtree) ORDER BY chats.id;

-- name: SubtreeDeepestFirst :many
WITH RECURSIVE subtree (id, depth) AS (
	SELECT chats.id, 0 FROM chats WHERE chats.id = sqlc.arg(chat)
	UNION ALL
	SELECT chats.id, subtree.depth + 1 FROM chats JOIN subtree ON chats.parent = subtree.id
)
SELECT chats.id, (SELECT count(*) FROM entries WHERE entries.chat = chats.id) AS entries
FROM subtree CROSS JOIN chats ON chats.id = subtree.id
ORDER BY subtree.depth DESC, chats.id;

-- name: LiveRunIn :one
SELECT * FROM runs WHERE chat IN (sqlc.slice(chats)) AND status IN ('queued', 'running', 'stopping') LIMIT 1;

-- name: CountDeleted :one
SELECT count(*) FROM deleted_chats WHERE id IN (sqlc.slice(chats));

-- name: Deleting :many
SELECT chats.id FROM chats
WHERE EXISTS (SELECT 1 FROM deleted_chats WHERE deleted_chats.id = chats.id)
	AND (chats.parent IS NULL OR NOT EXISTS (
		SELECT 1 FROM chats AS above JOIN deleted_chats ON deleted_chats.id = above.id WHERE above.id = chats.parent
	))
ORDER BY chats.id;

-- name: InsertDeleted :exec
INSERT INTO deleted_chats (id, sequence) VALUES (sqlc.arg(id), sqlc.arg(sequence));

-- name: Deleted :one
SELECT count(*) FROM deleted_chats WHERE id = sqlc.arg(id);

-- name: UnlinkChats :exec
UPDATE chats SET head = NULL, parent_run = NULL WHERE id IN (sqlc.slice(chats));

-- name: DeleteRuns :exec
DELETE FROM runs WHERE chat IN (sqlc.slice(chats));

-- name: DeleteEntries :exec
DELETE FROM entries WHERE chat IN (sqlc.slice(chats));

-- name: NewestEntries :one
SELECT CAST(coalesce(min(number), 0) AS INTEGER) AS cutoff, count(*) AS entries FROM (
	SELECT number FROM entries INDEXED BY entries_chat_outline WHERE chat = sqlc.arg(chat) ORDER BY number DESC LIMIT sqlc.arg(count)
);

-- name: FirstOfRunsFrom :one
SELECT CAST(coalesce(min(entries.number), 0) AS INTEGER) FROM entries WHERE entries.run IN (
	SELECT runs.id FROM runs WHERE runs.chat = sqlc.arg(chat)
		AND runs.input IN (SELECT inputs.id FROM entries AS inputs WHERE inputs.chat = sqlc.arg(chat) AND inputs.number >= sqlc.arg(cutoff))
);

-- name: DeleteRunsFrom :exec
DELETE FROM runs WHERE runs.chat = sqlc.arg(chat)
	AND runs.input IN (SELECT entries.id FROM entries WHERE entries.chat = sqlc.arg(chat) AND entries.number >= sqlc.arg(cutoff));

-- name: DeleteEntriesFrom :exec
DELETE FROM entries WHERE chat = sqlc.arg(chat) AND number >= sqlc.arg(cutoff);

-- name: ReportedTo :many
SELECT DISTINCT chat FROM inbox WHERE source IN (sqlc.slice(chats)) ORDER BY chat;

-- name: DeleteInbox :exec
DELETE FROM inbox WHERE chat IN (sqlc.slice(chats));

-- name: DeleteReports :exec
DELETE FROM inbox WHERE source IN (sqlc.slice(chats));

-- name: DeleteWithdrawn :exec
DELETE FROM withdrawn WHERE chat IN (sqlc.slice(chats));

-- name: ReleaseTerminals :exec
UPDATE terminals SET chat = NULL WHERE chat IN (sqlc.slice(chats));

-- name: DeleteChats :exec
DELETE FROM chats WHERE id IN (sqlc.slice(chats));

-- name: SetHeld :exec
UPDATE chats SET held = sqlc.arg(held) WHERE id = sqlc.arg(id);

-- name: NextNumber :one
SELECT CAST(coalesce(max(number), 0) + 1 AS INTEGER) FROM entries INDEXED BY entries_chat_outline WHERE chat = sqlc.arg(chat);

-- name: InsertEntryFiles :exec
INSERT INTO entry_files (entry) VALUES (sqlc.arg(entry));

-- name: InsertEntry :exec
-- RETURNING or a trigger would make SQLite keep a copy of every page the insert changes.
INSERT INTO entries (id, chat, parent, at, body, number, sequence, run)
VALUES (
	sqlc.arg(id),
	sqlc.arg(chat),
	sqlc.narg(parent),
	sqlc.arg(at),
	sqlc.arg(body),
	sqlc.arg(number),
	sqlc.arg(sequence),
	sqlc.arg(run)
);

-- name: LookupEntry :one
SELECT * FROM entries WHERE id = sqlc.arg(id);

-- name: Path :many
WITH RECURSIVE path (id, parent, depth) AS (
	SELECT entries.id, entries.parent, 0
	FROM entries
	WHERE entries.chat = sqlc.arg(chat) AND entries.id = sqlc.arg(tip)
	UNION ALL
	SELECT entries.id, entries.parent, path.depth + 1
	FROM path
	-- The + keeps SQLite from finding each parent by reading the whole chat.
	CROSS JOIN entries ON entries.id = path.parent AND +entries.chat = sqlc.arg(chat)
)
-- Sorting the IDs alone and joining the rows after keeps whole bodies out of
-- the temporary B-tree, which SQLite keeps in memory past its heap budget.
-- LIMIT -1 keeps SQLite from folding the sort back into the join. A parent
-- is numbered before its children, so the path from the root goes up by
-- number.
SELECT entries.*
FROM (
	SELECT entries.id, entries.number FROM path CROSS JOIN entries ON entries.id = path.id
	ORDER BY entries.number LIMIT -1
) AS ordered
CROSS JOIN entries ON entries.id = ordered.id
ORDER BY ordered.number;

-- name: EntriesAfter :many
SELECT entries.*
FROM (
	SELECT entries.id, entries.number FROM entries INDEXED BY entries_chat_seq_role
	WHERE entries.chat = sqlc.arg(chat) AND entries.sequence > sqlc.arg(after)
	ORDER BY entries.number LIMIT -1
) AS wanted
CROSS JOIN entries ON entries.id = wanted.id
ORDER BY wanted.number;

-- name: RunEntries :many
SELECT * FROM entries INDEXED BY entries_run_number WHERE run = sqlc.arg(run) ORDER BY number;

-- name: InsertRun :exec
INSERT INTO runs (id, chat, input, status, created_at, sequence, compact)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), 'queued', sqlc.arg(created_at), sqlc.arg(sequence), sqlc.arg(compact));

-- name: CopyRun :exec
INSERT INTO runs (id, chat, input, status, error, failure, resets_at, created_at, ended_at, before, after, changes, usage, compact, external, provider, model, observation, copied, sequence)
SELECT
	sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), runs.status, runs.error, runs.failure, runs.resets_at, runs.created_at, runs.ended_at,
	runs.before, runs.after, runs.changes, runs.usage, '', runs.external, runs.provider, runs.model, runs.observation, 1, sqlc.arg(sequence)
FROM runs
WHERE runs.id = sqlc.arg(original);

-- name: InsertEndedRun :exec
INSERT INTO runs (id, chat, input, status, created_at, ended_at, sequence, compact, external, provider, model)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), 'completed', sqlc.arg(created_at), sqlc.arg(ended_at), sqlc.arg(sequence), '', 1, sqlc.arg(provider), sqlc.arg(model));

-- name: InsertRunningRun :exec
INSERT INTO runs (id, chat, input, status, created_at, sequence, compact, external, inner_run)
VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(input), 'running', sqlc.arg(created_at), sqlc.arg(sequence), '', 1, sqlc.arg(inner_run));

-- name: CompactionRun :one
-- No CAST around the entry: SQLite can't use the index on json_extract(compact, '$.id') for a value cast.
SELECT * FROM runs INDEXED BY runs_compact WHERE compact != '' AND json_extract(compact, '$.id') = sqlc.arg(entry) ORDER BY id DESC LIMIT 1;

-- name: GetRun :one
SELECT * FROM runs WHERE id = sqlc.arg(id);

-- name: GetRuns :many
SELECT runs.*
FROM json_each(CAST(sqlc.arg(ids) AS TEXT)) AS wanted
CROSS JOIN runs ON runs.id = wanted.value;

-- name: RunsAfter :many
SELECT * FROM runs INDEXED BY runs_chat_seq_status WHERE chat = sqlc.arg(chat) AND sequence > sqlc.arg(after) ORDER BY id;

-- name: LiveRun :one
SELECT * FROM runs INDEXED BY runs_live WHERE chat = sqlc.arg(chat) AND status IN ('queued', 'running', 'stopping');

-- name: LatestRun :one
SELECT * FROM runs INDEXED BY runs_chat_id WHERE chat = sqlc.arg(chat) ORDER BY id DESC LIMIT 1;

-- name: OldestQueuedRun :one
SELECT * FROM runs INDEXED BY runs_status WHERE status = 'queued' ORDER BY id LIMIT 1;

-- name: UnfinishedRuns :many
SELECT * FROM runs INDEXED BY runs_status WHERE status IN ('running', 'stopping') ORDER BY id;

-- name: LiveRuns :many
SELECT * FROM runs INDEXED BY runs_status WHERE status IN ('queued', 'running', 'stopping') ORDER BY id;

-- name: SetRunStatus :exec
UPDATE runs SET status = sqlc.arg(status), error = sqlc.arg(reason), failure = sqlc.arg(failure), inner_error = NULL, ended_at = sqlc.arg(ended_at), sequence = sqlc.arg(sequence)
WHERE id = sqlc.arg(id);

-- name: SetInnerOutcome :exec
UPDATE runs SET inner_error = sqlc.arg(reason) WHERE id = sqlc.arg(id) AND inner_error IS NULL;

-- name: RetryRun :exec
UPDATE runs SET status = 'queued', error = '', failure = '', resets_at = '', ended_at = '', created_at = sqlc.arg(created_at),
	provider = sqlc.arg(provider), model = sqlc.arg(model), sequence = sqlc.arg(sequence)
WHERE id = sqlc.arg(id);

-- name: SetRunResetsAt :exec
UPDATE runs SET resets_at = sqlc.arg(resets_at) WHERE id = sqlc.arg(id);

-- name: SetRunBefore :exec
UPDATE runs SET before = sqlc.arg(before), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: SetRunAfter :exec
UPDATE runs SET after = sqlc.arg(after), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: SetRunChanges :exec
UPDATE runs SET changes = sqlc.arg(changes), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: SetRunUsage :exec
UPDATE runs SET usage = sqlc.arg(usage), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: SetRunObservation :exec
UPDATE runs SET observation = sqlc.arg(observation), sequence = sqlc.arg(sequence) WHERE id = sqlc.arg(id);

-- name: KeepRunObservation :exec
UPDATE runs SET observation = sqlc.arg(observation) WHERE id = sqlc.arg(id);

-- name: SetRunModel :exec
UPDATE runs SET provider = sqlc.arg(provider), model = sqlc.arg(model) WHERE id = sqlc.arg(id);

-- name: SetRunExternal :exec
UPDATE runs SET external = 1 WHERE id = sqlc.arg(id);

-- name: Spending :many
SELECT created_at, chat, provider, model, usage FROM runs INDEXED BY runs_spent
WHERE usage != '' AND copied = 0 AND created_at >= sqlc.arg(since) AND created_at < sqlc.arg(until)
ORDER BY created_at;

-- name: SpendingBelow :many
WITH RECURSIVE subtree (id) AS (
	SELECT chats.id FROM chats WHERE chats.id = sqlc.arg(chat)
	UNION
	SELECT chats.id FROM chats JOIN subtree ON chats.parent = subtree.id
)
SELECT runs.created_at, runs.chat, runs.provider, runs.model, runs.usage
FROM subtree CROSS JOIN runs ON runs.chat = subtree.id
WHERE runs.usage != '' AND runs.copied = 0 AND runs.created_at >= sqlc.arg(since) AND runs.created_at < sqlc.arg(until)
ORDER BY runs.created_at;

-- name: Origins :many
SELECT chats.id, chats.parent, chats.title, chats.folder, chats.project_folder FROM chats
WHERE chats.id IN (sqlc.slice(chats)) AND NOT EXISTS (SELECT 1 FROM deleted_chats WHERE deleted_chats.id = chats.id);

-- name: FirstSpent :one
SELECT CAST(COALESCE(MIN(created_at), '') AS TEXT) FROM runs INDEXED BY runs_spent WHERE usage != '' AND copied = 0;

-- name: Enqueue :exec
INSERT INTO inbox (id, chat, delivery, text, source, ended, question, job, sent_by, files, place)
VALUES (
	sqlc.arg(id), sqlc.arg(chat), sqlc.arg(delivery), sqlc.arg(text), sqlc.narg(source), sqlc.arg(ended), sqlc.narg(question), sqlc.arg(job), sqlc.arg(sent_by), sqlc.arg(files),
	(SELECT coalesce(max(waiting.place), 0) + 1 FROM inbox AS waiting WHERE waiting.chat = sqlc.arg(chat))
);

-- name: Waiting :one
SELECT * FROM inbox WHERE id = sqlc.arg(id);

-- name: Inbox :many
SELECT * FROM inbox WHERE chat = sqlc.arg(chat) ORDER BY place, position;

-- name: Dequeue :execrows
DELETE FROM inbox WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id);

-- name: EditWaiting :exec
UPDATE inbox SET delivery = sqlc.arg(delivery), text = sqlc.arg(text), files = sqlc.arg(files)
WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id);

-- name: PlaceWaiting :exec
UPDATE inbox SET place = sqlc.arg(place) WHERE chat = sqlc.arg(chat) AND id = sqlc.arg(id);

-- name: Withdraw :exec
INSERT INTO withdrawn (id, chat, text, files)
SELECT inbox.id, inbox.chat, inbox.text, inbox.files FROM inbox WHERE inbox.chat = sqlc.arg(chat) AND inbox.id = sqlc.arg(id);

-- name: KeepWithdrawn :exec
INSERT INTO withdrawn (id, chat, text, files, run) VALUES (sqlc.arg(id), sqlc.arg(chat), sqlc.arg(text), sqlc.arg(files), sqlc.arg(run));

-- name: TakenBack :many
SELECT * FROM withdrawn WHERE run IN (sqlc.arg(run), sqlc.arg(unreleased)) ORDER BY rowid;

-- name: Unreleased :many
SELECT * FROM withdrawn WHERE run GLOB 'unreleased *' ORDER BY rowid;

-- name: ReleaseWithdrawn :exec
UPDATE withdrawn SET run = substr(run, length('unreleased *'))
WHERE chat = sqlc.arg(chat) AND run GLOB 'unreleased *' AND id IN (sqlc.slice(messages));

-- name: Withdrawn :one
SELECT * FROM withdrawn WHERE id = sqlc.arg(id);

-- name: DeleteRun :exec
DELETE FROM runs WHERE id = sqlc.arg(id);

-- name: DeleteRunEntries :exec
DELETE FROM entries WHERE run = sqlc.arg(run);

-- name: DeleteEntry :exec
DELETE FROM entries WHERE id = sqlc.arg(id);

-- name: OutlineBefore :many
SELECT
	CAST(entry_outlines.id AS TEXT) AS id,
	CAST(coalesce(entry_outlines.parent, '') AS TEXT) AS parent,
	CAST(entry_outlines.run AS TEXT) AS run,
	entry_outlines.number,
	CAST(entry_outlines.role AS TEXT) AS role
FROM entry_outlines
WHERE entry_outlines.chat = sqlc.arg(chat) AND entry_outlines.number > sqlc.arg(after) AND entry_outlines.number <= (
	SELECT entries.number FROM entries WHERE entries.id = sqlc.arg(tip) AND entries.chat = sqlc.arg(chat)
)
ORDER BY entry_outlines.number DESC
LIMIT sqlc.arg(count);

-- name: OutlineFrom :many
SELECT
	CAST(entry_outlines.id AS TEXT) AS id,
	CAST(coalesce(entry_outlines.parent, '') AS TEXT) AS parent,
	CAST(entry_outlines.run AS TEXT) AS run,
	entry_outlines.number,
	CAST(entry_outlines.role AS TEXT) AS role
FROM entry_outlines
WHERE entry_outlines.chat = sqlc.arg(chat) AND entry_outlines.number >= sqlc.arg(number)
ORDER BY entry_outlines.number DESC;

-- name: EntriesByID :many
SELECT entries.*
FROM json_each(CAST(sqlc.arg(ids) AS TEXT)) AS wanted
CROSS JOIN entries ON entries.id = wanted.value AND +entries.chat = sqlc.arg(chat);

-- name: ChatOutline :many
SELECT * FROM entry_outlines WHERE chat = sqlc.arg(chat) ORDER BY number;

-- name: UserSiblings :many
SELECT entry_outlines.*
FROM json_each(CAST(sqlc.arg(parents) AS TEXT)) AS wanted
CROSS JOIN entry_outlines ON entry_outlines.parent = wanted.value AND +entry_outlines.chat = sqlc.arg(chat) AND entry_outlines.role = 'user';

-- name: RootUserSiblings :many
SELECT * FROM entry_outlines
WHERE chat = sqlc.arg(chat) AND role = 'user' AND parent IS NULL;

-- name: AttachedFile :one
SELECT
	CAST(coalesce(part.value ->> '$.path', '') AS TEXT) AS path,
	CAST(coalesce(part.value ->> '$.name', '') AS TEXT) AS name,
	CAST(coalesce(part.value ->> '$.mime', '') AS TEXT) AS mime,
	CAST(coalesce(part.value ->> '$.size', 0) AS INTEGER) AS size
FROM entry_outlines
CROSS JOIN entry_files ON entry_files.entry = entry_outlines.id
CROSS JOIN entries ON entries.id = entry_files.entry, json_each(entries.body, '$.parts') AS part
WHERE entry_outlines.chat = sqlc.arg(chat)
	AND part.value ->> '$.type' = 'file'
	AND part.value ->> '$.path' = CAST(sqlc.arg(path) AS TEXT)
ORDER BY entry_outlines.number DESC, part.key DESC
LIMIT 1;

-- name: RootRows :many
SELECT * FROM chat_rows
WHERE parent IS NULL AND archived = sqlc.arg(archived) AND (sequence < sqlc.arg(before) OR (sequence = sqlc.arg(before) AND id < CAST(sqlc.arg(before_id) AS TEXT)))
  AND (CAST(sqlc.arg(search) AS TEXT) = '' OR instr(fold(title), fold(CAST(sqlc.arg(search) AS TEXT))) > 0)
ORDER BY sequence DESC, id DESC
LIMIT sqlc.arg(count);

-- name: ChildRows :many
SELECT * FROM chat_rows
WHERE parent = sqlc.arg(parent) AND (side OR NOT CAST(sqlc.arg(sides_only) AS BOOLEAN)) AND (sequence < sqlc.arg(before) OR (sequence = sqlc.arg(before) AND id < CAST(sqlc.arg(before_id) AS TEXT)))
  AND (CAST(sqlc.arg(search) AS TEXT) = '' OR instr(fold(title), fold(CAST(sqlc.arg(search) AS TEXT))) > 0)
ORDER BY sequence DESC, id DESC
LIMIT sqlc.arg(count);

-- name: BusyChildRows :many
SELECT * FROM chat_rows
WHERE parent IS NOT NULL
	AND id IN (SELECT runs.chat FROM runs WHERE runs.status IN ('queued', 'running', 'stopping'))
ORDER BY sequence DESC, id DESC;

-- name: RowsByID :many
SELECT chat_rows.*
FROM json_each(CAST(sqlc.arg(ids) AS TEXT)) AS wanted
CROSS JOIN chat_rows ON chat_rows.id = wanted.value;

-- name: RunTips :many
SELECT entries.run, CAST(max(entries.number) AS INTEGER) AS number
FROM json_each(CAST(sqlc.arg(runs) AS TEXT)) AS wanted
CROSS JOIN entries INDEXED BY entries_run_number ON entries.run = wanted.value
GROUP BY entries.run;

-- name: Outcomes :many
SELECT entries.id, CAST(coalesce(entries.body ->> '$.outcome', '') AS TEXT) AS outcome
FROM json_each(CAST(sqlc.arg(ids) AS TEXT)) AS wanted
CROSS JOIN entries INDEXED BY entries_outcome ON entries.chat = sqlc.arg(chat) AND entries.id = wanted.value;
-- name: InsertTerminal :exec
INSERT INTO terminals (id, chat, folder, command, title, columns, rows, pid, started_at, status)
VALUES (sqlc.arg(id), sqlc.narg(chat), sqlc.arg(folder), sqlc.arg(command), sqlc.arg(title), sqlc.arg(columns), sqlc.arg(rows), sqlc.arg(pid), sqlc.arg(started_at), 'running');

-- name: ExitTerminal :exec
UPDATE terminals SET status = 'exited', code = sqlc.arg(code), resume = NULL, resume_dir = NULL WHERE id = sqlc.arg(id) AND status = 'running';

-- name: RenameTerminal :exec
UPDATE terminals SET title = sqlc.arg(title) WHERE id = sqlc.arg(id);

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

-- name: SnapshotRoots :many
SELECT runs.before AS root FROM runs WHERE runs.before != '' AND (runs.ended_at = '' OR runs.ended_at >= sqlc.arg(since))
UNION SELECT runs.after FROM runs WHERE runs.after != '' AND (runs.ended_at = '' OR runs.ended_at >= sqlc.arg(since))
UNION SELECT runs.changes ->> '$.before' FROM runs WHERE runs.changes != '' AND runs.changes ->> '$.before' IS NOT NULL AND (runs.ended_at = '' OR runs.ended_at >= sqlc.arg(since))
UNION SELECT runs.changes ->> '$.after' FROM runs WHERE runs.changes != '' AND runs.changes ->> '$.after' IS NOT NULL AND (runs.ended_at = '' OR runs.ended_at >= sqlc.arg(since))
UNION SELECT edit.value ->> '$.old' FROM entries, json_each(entries.body, '$.edits') AS edit WHERE json_type(entries.body, '$.edits') IS NOT NULL AND entries.at >= sqlc.arg(since) AND edit.value ->> '$.old' IS NOT NULL
UNION SELECT edit.value ->> '$.new' FROM entries, json_each(entries.body, '$.edits') AS edit WHERE json_type(entries.body, '$.edits') IS NOT NULL AND entries.at >= sqlc.arg(since) AND edit.value ->> '$.new' IS NOT NULL;

-- name: SentFiles :many
SELECT CAST(part.value ->> '$.path' AS TEXT) AS path
FROM entry_files CROSS JOIN entries ON entries.id = entry_files.entry, json_each(entries.body, '$.parts') AS part
WHERE part.value ->> '$.type' = 'file' AND part.value ->> '$.path' IS NOT NULL
UNION SELECT file.value ->> '$.path' FROM inbox, json_each(inbox.files) AS file WHERE file.value ->> '$.path' IS NOT NULL
UNION SELECT file.value ->> '$.path' FROM withdrawn, json_each(withdrawn.files) AS file WHERE file.value ->> '$.path' IS NOT NULL;

-- name: ChatsByFolder :many
SELECT CAST(iif(project_folder != '', project_folder, folder) AS TEXT) AS project, count(*) AS chats FROM chats WHERE parent IS NULL AND archived = 0 AND folder != '' GROUP BY 1;

-- name: BusyFolders :many
SELECT DISTINCT CAST(iif(chats.project_folder != '', chats.project_folder, chats.folder) AS TEXT) AS project FROM runs JOIN chats ON chats.id = runs.chat
WHERE runs.status IN ('queued', 'running', 'stopping') AND chats.folder != '';

-- name: PinnedRows :many
SELECT * FROM chat_rows
WHERE parent IS NULL AND archived = 0 AND pinned = 1
ORDER BY sequence DESC, id DESC
LIMIT sqlc.arg(count);

-- name: InsertCanvasVersion :exec
INSERT INTO canvas_versions (chat, canvas, version, call, title, code, runtime, height, state, error)
VALUES (sqlc.arg(chat), sqlc.arg(canvas), sqlc.arg(version), sqlc.arg(call), sqlc.arg(title), sqlc.arg(code), sqlc.arg(runtime), sqlc.arg(height), sqlc.narg(state), sqlc.arg(error));

-- name: LatestCanvasVersion :one
SELECT version, state FROM canvas_versions WHERE chat = sqlc.arg(chat) AND canvas = sqlc.arg(canvas)
ORDER BY version DESC LIMIT 1;

-- name: GetCanvasVersion :one
SELECT * FROM canvas_versions WHERE chat = sqlc.arg(chat) AND canvas = sqlc.arg(canvas) AND version = sqlc.arg(version);

-- name: ChatCanvasVersions :many
SELECT canvas, version, call, title, runtime, height, error FROM canvas_versions WHERE chat = sqlc.arg(chat) ORDER BY canvas, version;

-- name: SetCanvasState :execrows
UPDATE canvas_versions SET state = sqlc.narg(state)
WHERE chat = sqlc.arg(chat) AND canvas = sqlc.arg(canvas) AND version = sqlc.arg(version);

-- name: ReportCanvas :execrows
UPDATE canvas_versions SET
	height = iif(CAST(sqlc.arg(height) AS INTEGER) > 0, sqlc.arg(height), height),
	error = iif(CAST(sqlc.arg(error) AS TEXT) != '', sqlc.arg(error), error)
WHERE chat = sqlc.arg(chat) AND canvas = sqlc.arg(canvas) AND version = sqlc.arg(version);

-- name: CopyCanvases :exec
INSERT INTO canvas_versions (chat, canvas, version, call, title, code, runtime, height, state, error)
SELECT sqlc.arg(copy), source.canvas, source.version, source.call, source.title, source.code, source.runtime, source.height, source.state, source.error
FROM canvas_versions AS source WHERE source.chat = sqlc.arg(original);

-- name: DeleteCanvases :exec
DELETE FROM canvas_versions WHERE chat IN (sqlc.slice(chats));

-- name: Desks :many
SELECT id, label, position, revision, body FROM desks ORDER BY position, id;

-- name: PutDesk :exec
INSERT INTO desks (id, label, position, revision, body)
VALUES (sqlc.arg(id), sqlc.arg(label), sqlc.arg(position), sqlc.arg(revision), sqlc.arg(body))
ON CONFLICT (id) DO UPDATE SET label = excluded.label, position = excluded.position, revision = excluded.revision, body = excluded.body;

-- name: ReviewFiles :many
SELECT * FROM review_files ORDER BY path;

-- name: PutReviewFile :exec
INSERT INTO review_files (path, base, created, chats, version, created_at, updated_at, head)
VALUES (sqlc.arg(path), sqlc.narg(base), sqlc.arg(created), sqlc.arg(chats), sqlc.arg(version), sqlc.arg(created_at), sqlc.arg(updated_at), sqlc.arg(head))
ON CONFLICT (path) DO UPDATE SET head = excluded.head, base = excluded.base, created = excluded.created, chats = excluded.chats, version = excluded.version, updated_at = excluded.updated_at;

-- name: DeleteReviewFile :exec
DELETE FROM review_files WHERE path = sqlc.arg(path);
