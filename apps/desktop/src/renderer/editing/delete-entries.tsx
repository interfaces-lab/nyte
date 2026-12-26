import type { Connection } from "@nyte-ai/sdk/connect";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import type { ConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { toast } from "@nyte-ai/ui/toast";
import type { ComponentProps, ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { confirmations } from "../lib/confirmations.ts";
import { unsavedUnder } from "./unsaved-under.ts";

export interface DeleteTarget {
  /** What to delete, a folder with a slash at its end. */
  readonly paths: readonly string[];
  /** The files among them with unsaved text, which the Trash doesn't get. */
  readonly unsaved?: readonly string[];
}

function bare(path: string): string {
  return path.replace(/\/+$/u, "");
}

async function deleteEntry(
  connection: Connection,
  folder: string,
  target: DeleteTarget,
  onDeleted: (path: string) => void,
): Promise<void> {
  const paths = target.paths.map(bare);

  try {
    await connection.call("files.remove", { folder, paths });
  } catch (cause: unknown) {
    toast.add({
      type: "error",
      title: `Couldn’t delete ${deletedName(paths)}`,
      description: errorMessage(cause),
    });

    return;
  }
  for (const path of paths) onDeleted(path);
  await dropUnsaved(connection, folder, target.unsaved ?? []);
}

// WARNING: the server keeps the unsaved text of a file that is gone, and a quit would bring it back.
async function dropUnsaved(
  connection: Connection,
  folder: string,
  files: readonly string[],
): Promise<void> {
  await Promise.all(
    files.map((path) =>
      connection
        .call("documents.reload", { folder, path }, { waits: true })
        .catch((cause: unknown) => {
          toast.add({
            type: "error",
            title: `Couldn’t drop the unsaved changes in ${deletedName([path])}`,
            description: errorMessage(cause),
          });
        }),
    ),
  );
}

/** Deletes at once when the setting says not to ask, unless unsaved text would be lost. */
export async function askToDelete(
  handle: ConfirmHandle<DeleteTarget>,
  { connection, folder }: { readonly connection: Connection; readonly folder: string },
  paths: readonly string[],
  onDeleted: (path: string) => void,
): Promise<void> {
  const unsaved = await unsavedUnder(connection, folder, paths).catch(() => []);

  if (confirmations.deleteFile.get() || unsaved.length > 0) {
    handle.openWithPayload({ paths, unsaved });
  } else await deleteEntry(connection, folder, { paths }, onDeleted);
}

const NAMED_IN_QUESTION = 5;

function namedPaths(paths: readonly string[]): string {
  const named = paths.slice(0, NAMED_IN_QUESTION).map((path) => `“${path}”`);
  const left = paths.length - named.length;

  return new Intl.ListFormat("en").format(left > 0 ? [...named, `${String(left)} more`] : named);
}

function deletedName(paths: readonly string[]): string {
  return paths.length === 1 ? (paths[0]?.split("/").at(-1) ?? "") : `${String(paths.length)} items`;
}

function deleteQuestion(target: DeleteTarget): string {
  const { unsaved = [] } = target;
  const question = trashQuestion(target);

  return unsaved.length === 0
    ? question
    : `${question} Unsaved changes in ${namedPaths(unsaved)} will be lost.`;
}

function trashQuestion(target: DeleteTarget): string {
  const [first = "", ...others] = target.paths.map(bare);
  const isFolder = target.paths.some((path) => path.endsWith("/"));

  if (others.length === 0) {
    return isFolder
      ? `Move “${first}” and its contents to the Trash?`
      : `Move “${first}” to the Trash?`;
  }

  return `Move ${namedPaths([first, ...others])} to the Trash?`;
}

export function DeleteDialog({
  handle,
  finalFocus,
  connection,
  folder,
  onDeleted,
}: {
  readonly handle: ConfirmHandle<DeleteTarget>;
  readonly finalFocus?: ComponentProps<typeof ConfirmDialog>["finalFocus"];
  readonly connection: Connection;
  readonly folder: string;
  readonly onDeleted: (path: string) => void;
}): ReactElement {
  return (
    <ConfirmDialog
      handle={handle}
      finalFocus={finalFocus}
      onDontAskAgain={() => confirmations.deleteFile.set(false)}
    >
      {(target) => ({
        title: `Delete ${deletedName(target.paths.map(bare))}?`,
        description: deleteQuestion(target),
        confirmLabel: "Delete",
        onConfirm: () => {
          handle.close();
          void deleteEntry(connection, folder, target, onDeleted);
        },
      })}
    </ConfirmDialog>
  );
}
