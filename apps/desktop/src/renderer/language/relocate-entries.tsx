import type { Connection } from "@nyte-ai/sdk/connect";
import { useSettingsFeed } from "@nyte-ai/sdk/react";
import type { CodeAnswer, CodeChange, Result, SettingsSetting } from "@nyte-ai/sdk/server";
import { settingValue } from "@nyte-ai/sdk/view";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import type { ConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { toast } from "@nyte-ai/ui/toast";
import type { FileTree, FileTreeRenameEvent } from "@nyte-ai/ui/trees";
import { useLayoutEffect, useRef } from "react";
import type { ComponentProps, ReactElement, RefObject } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import type { TreeMove } from "../editing/tree-drop.ts";
import { barePath } from "../workbench/tree-paths.ts";
import { gapsNamed } from "./engine.ts";

/** A move made on disk, by paths relative to the folder. */
export interface Moved {
  readonly from: string;
  readonly to: string;
}

/** One thing the user did in a tree: a rename of a row, or a drag of one or several. */
export type Gesture =
  | { readonly kind: "rename"; readonly event: FileTreeRenameEvent }
  | { readonly kind: "drag"; readonly rows: readonly TreeMove[] };

/** What a move in a tree does to what refers to the moved files: the values of the server's setting. */
export type UpdateImports = "ask" | "always" | "never";

interface Held {
  readonly row: TreeMove;
  /** Names the move the server planned, so that it is made only if it is still this one. */
  readonly id: string;
  readonly answer: CodeAnswer;
  /** Every file the move changes: the moved ones, from and to, and the others. */
  readonly changes: readonly CodeChange[];
}

interface Question {
  /** `imports` asks whether to update what refers to the rows, `unchecked` whether to move what the server could not check. */
  readonly kind: "imports" | "unchecked";
  readonly gesture: Gesture["kind"];
  readonly held: readonly Held[];
}

type Answer =
  | { readonly kind: "cancel" }
  | { readonly kind: "relocate" | "move"; readonly remember: boolean };

/** The one question of a gesture: whether to update what refers to the rows, or to move what the server could not check. */
export interface RelocateQuestion {
  readonly handle: ConfirmHandle<Question>;
  readonly ask: (question: Question) => Promise<Answer>;
  /** Keeps the next answer as the setting, so the question is not asked again. */
  readonly remember: () => void;
  /** Settles the question, and closes the dialog for an answer other than cancel. */
  readonly answer: (kind: Answer["kind"]) => void;
}

/** A question for one tree, which a {@linkcode RelocateDialog} draws. */
export function createRelocateQuestion(): RelocateQuestion {
  const handle = createConfirmHandle<Question>();
  let settle = (_answer: Answer): void => undefined;
  let remembered = false;

  return {
    handle,
    async ask(question) {
      settle({ kind: "cancel" });
      const { promise, resolve } = Promise.withResolvers<Answer>();

      settle = resolve;
      remembered = false;
      handle.openWithPayload(question);

      return promise;
    },
    remember: () => {
      remembered = true;
    },
    answer: (kind) => {
      settle(kind === "cancel" ? { kind } : { kind, remember: remembered });
      if (kind !== "cancel") handle.close();
    },
  };
}

const UPDATE_IMPORTS = "editor.update_imports";

/** Follows the setting for a tree's callbacks, which the tree reads once and which run outside render. */
export function useUpdateImports(connection: Connection): RefObject<UpdateImports> {
  const feed = useSettingsFeed(connection);
  const value = feed.status === "ready" ? updateImports(feed.data.settings) : "ask";
  const latest = useRef(value);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the tree's callbacks run outside render and read the latest setting
  useLayoutEffect(() => {
    latest.current = value;
  });

  return latest;
}

function updateImports(settings: readonly SettingsSetting[]): UpdateImports {
  const setting = settings.find((entry) => entry.id === UPDATE_IMPORTS);
  const value = setting === undefined ? undefined : settingValue(setting);

  return value === "always" || value === "never" ? value : "ask";
}

interface Place {
  readonly connection: Connection;
  readonly folder: string;
  /** The setting when the gesture was made. */
  readonly imports: UpdateImports;
}

interface Moving {
  readonly place: Place;
  readonly made: Set<TreeMove>;
  readonly changedPaths: Set<string>;
}

/**
 * Moves the rows of one gesture as the setting says. `always` moves them with `code.relocate`,
 * which updates what refers to them; `never` with `files.move` alone; `ask` plans each move first
 * and asks once whether to update the files the plans change besides the moved ones. A move the
 * server could not check is asked about too, unless the setting is `never`. The answer holds for
 * the whole gesture: a planned move that an earlier one has made stale is planned again as it is
 * made. An error is shown and ends the gesture. Every row not moved goes back to where it is on
 * disk, and the moves made are returned.
 */
export async function relocateRows(
  model: FileTree,
  question: RelocateQuestion,
  place: Place,
  gesture: Gesture,
): Promise<readonly Moved[]> {
  const rows = gesture.kind === "rename" ? [renamedRow(gesture.event)] : gesture.rows;
  const moving: Moving = { place, made: new Set(), changedPaths: new Set() };
  let failure: unknown;

  try {
    await moveRows(question, moving, gesture, rows);
  } catch (cause: unknown) {
    failure = cause;
  }

  const left = rows.filter((row) => !moving.made.has(row));

  for (const row of left) {
    if (model.getItem(row.to) !== null) model.move(row.to, row.path);
  }
  if (failure !== undefined) {
    toast.add({
      type: "error",
      title: failedTitle(gesture, left),
      description: errorMessage(failure),
    });
  }

  return rows.filter((row) => moving.made.has(row)).map(moved);
}

function renamedRow({ sourcePath, destinationPath, isFolder }: FileTreeRenameEvent): TreeMove {
  const slash = isFolder ? "/" : "";

  return { path: `${sourcePath}${slash}`, to: `${destinationPath}${slash}` };
}

async function moveRows(
  question: RelocateQuestion,
  moving: Moving,
  gesture: Gesture,
  rows: readonly TreeMove[],
): Promise<void> {
  const { imports } = moving.place;

  if (imports === "never") {
    await moveEach(moving, rows);

    return;
  }

  const held = await relocateEach(moving, rows);

  if (held.length === 0) return;
  const kind =
    imports === "ask" && held.some((plan) => others(plan).length > 0) ? "imports" : "unchecked";
  const answer = await question.ask({ kind, gesture: gesture.kind, held });

  if (answer.kind === "cancel") return;
  if (answer.remember) keep(moving.place, answer.kind === "relocate" ? "always" : "never");
  if (answer.kind === "move") {
    await moveEach(
      moving,
      held.map(({ row }) => row),
    );

    return;
  }
  for (const plan of held) await apply(moving, plan);
}

async function moveEach({ place, made }: Moving, rows: readonly TreeMove[]): Promise<void> {
  for (const row of rows) {
    const { from, to } = moved(row);

    await place.connection.call("files.move", { folder: place.folder, from, to });
    made.add(row);
  }
}

async function relocateEach(moving: Moving, rows: readonly TreeMove[]): Promise<readonly Held[]> {
  const ask = moving.place.imports === "ask";
  const held: Held[] = [];

  for (const row of rows) {
    const result = await relocate(moving, row, ask ? { plan: true } : {});

    if (result.applied || result.id === undefined) continue;
    const plan = { row, id: result.id, answer: result.answer, changes: result.changes };

    if (ask && plan.answer.state === "complete" && others(plan).length === 0) {
      await apply(moving, plan);
    } else if (ask || plan.answer.state === "partial") held.push(plan);
  }

  return held;
}

function others({ changes }: Held): readonly string[] {
  return changes.flatMap((change) => (change.operation === "move" ? [] : [change.path]));
}

async function apply(moving: Moving, plan: Held): Promise<void> {
  const stale = plan.changes.some((change) =>
    touched(change).some((path) => moving.changedPaths.has(path)),
  );

  await relocate(moving, plan.row, {
    ...(stale ? {} : { expect: plan.id }),
    ...(plan.answer.state === "complete" ? {} : { partial: true }),
  });
}

async function relocate(
  { place, made, changedPaths }: Moving,
  row: TreeMove,
  options: { readonly plan?: true; readonly expect?: string; readonly partial?: true },
): Promise<Result<"code.relocate">> {
  const { from, to } = moved(row);
  const result = await place.connection.call("code.relocate", {
    folder: place.folder,
    path: from,
    to,
    ...options,
  });

  if (result.applied) {
    made.add(row);
    for (const path of result.changes.flatMap(touched)) changedPaths.add(path);
  }

  return result;
}

function touched(change: CodeChange): readonly string[] {
  return change.from === undefined ? [change.path] : [change.path, change.from];
}

function keep({ connection }: Place, value: UpdateImports): void {
  connection.call("settings.set", { id: UPDATE_IMPORTS, value }).catch((cause: unknown) => {
    toast.add({
      type: "error",
      title: "Couldn't change the setting.",
      description: errorMessage(cause),
    });
  });
}

function moved(row: TreeMove): Moved {
  return { from: barePath(row.path), to: barePath(row.to) };
}

function failedTitle(gesture: Gesture, left: readonly TreeMove[]): string {
  if (gesture.kind === "rename") return `Couldn't rename ${gesture.event.sourcePath}`;

  return `Couldn't move ${left.length === 1 ? barePath(left[0]?.path ?? "") : `${String(left.length)} items`}`;
}

function named(held: readonly Held[]): string {
  const path = barePath(held[0]?.row.path ?? "");

  return held.length === 1
    ? `“${path.slice(path.lastIndexOf("/") + 1)}”`
    : `${String(held.length)} items`;
}

function notChecked(held: readonly Held[]): string {
  return gapsNamed({
    state: "partial",
    unchecked: held.flatMap(({ answer }) => answer.unchecked ?? []),
  });
}

function refersTo(held: readonly Held[]): string {
  const files = new Set(held.flatMap(others)).size;
  const said = `${String(files)} ${files === 1 ? "file refers" : "files refer"} to ${held.length === 1 ? "it" : "them"}.`;

  return held.every(({ answer }) => answer.state === "complete")
    ? said
    : `${said} Not checked: ${notChecked(held)}. Imports are updated only where checked.`;
}

/** Asks the question of a gesture, in the words of the server's answers. */
export function RelocateDialog({
  question,
  finalFocus,
}: {
  readonly question: RelocateQuestion;
  readonly finalFocus?: ComponentProps<typeof ConfirmDialog>["finalFocus"];
}): ReactElement {
  return (
    <ConfirmDialog
      handle={question.handle}
      finalFocus={finalFocus}
      onClose={() => question.answer("cancel")}
    >
      {({ kind, gesture, held }) => {
        const verb = gesture === "rename" ? "Rename" : "Move";

        return kind === "imports"
          ? {
              title: `Update imports for ${named(held)}?`,
              description: refersTo(held),
              confirmLabel: `${verb} Only`,
              onConfirm: () => question.answer("move"),
              rescue: { label: "Update Imports", onClick: () => question.answer("relocate") },
              onDontAskAgain: question.remember,
            }
          : {
              title: `${verb} ${named(held)} without checking what refers to ${held.length === 1 ? "it" : "them"}?`,
              description: `Not checked: ${notChecked(held)}. Only what was checked is updated.`,
              confirmLabel: `${verb} Anyway`,
              onConfirm: () => question.answer("relocate"),
            };
      }}
    </ConfirmDialog>
  );
}
