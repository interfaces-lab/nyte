import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import type { FileTree, FileTreeRenameEvent } from "@nyte-ai/ui/trees";
import { errorMessage } from "../../shared/error-message.ts";
import { barePath } from "../workbench/tree-paths.ts";

interface TreeNamingOptions {
  readonly connection: Connection;
  /** The folder the tree lists now. A name started in one folder is not made in another. */
  readonly folder: () => string;
  /** Called once a new file or folder is made, with its path relative to the folder. */
  readonly onCreated: (kind: "file" | "folder", path: string) => void;
  readonly onRename: (event: FileTreeRenameEvent) => void;
}

interface Naming {
  readonly model: FileTree;
  readonly kind: "file" | "folder";
  readonly placeholder: string;
  readonly folder: string;
}

/**
 * Names a new file or folder, and renames a row, in the tree's own field in the row. `renaming`
 * goes to the tree's options, and `start` adds a row with a free name and opens its field.
 */
export function createTreeNaming(options: TreeNamingOptions) {
  let pending: Naming | undefined;

  return {
    renaming: {
      canRename: (item: { readonly path: string }) => item.path !== "",
      onRename: (event: FileTreeRenameEvent) => {
        const naming = pending;

        if (
          naming !== undefined &&
          barePath(event.sourcePath) === barePath(naming.placeholder) &&
          event.isFolder === (naming.kind === "folder") &&
          naming.folder === options.folder()
        ) {
          pending = undefined;
          void create(options, naming, event.destinationPath);

          return;
        }

        options.onRename(event);
      },
      onError: (message: string) => toast.add({ type: "error", title: message }),
    },
    start(
      model: FileTree,
      kind: "file" | "folder",
      directory: string,
      taken: (path: string) => boolean,
    ): void {
      const base = kind === "file" ? "untitled" : "new-folder";

      const name =
        [base, ...Array.from({ length: 50 }, (_, index) => `${base}-${String(index + 2)}`)].find(
          (candidate) => !taken(`${directory}${candidate}`) && !taken(`${directory}${candidate}/`),
        ) ?? `${base}-${crypto.randomUUID().slice(0, 8)}`;

      const placeholder = `${directory}${name}${kind === "folder" ? "/" : ""}`;

      model.add(placeholder);
      pending = { model, kind, placeholder, folder: options.folder() };
      requestAnimationFrame(() => model.startRenaming(placeholder, { removeIfCanceled: true }));
    },
  };
}

async function create(options: TreeNamingOptions, naming: Naming, path: string): Promise<void> {
  const { connection } = options;
  const folder = options.folder();

  try {
    await (naming.kind === "folder"
      ? connection.call("files.mkdir", { folder, path: barePath(path) })
      : connection
          .call("files.write", { folder, path: barePath(path), text: "", expect: "absent" })
          .catch((cause: unknown) => {
            throw cause instanceof ServerError && cause.code === "conflict"
              ? new Error("A file with that name already exists.")
              : cause;
          }));
  } catch (cause: unknown) {
    naming.model.remove(path, { recursive: true });
    toast.add({
      type: "error",
      title: `Couldn't create ${barePath(path)}`,
      description: errorMessage(cause),
    });

    return;
  }

  options.onCreated(naming.kind, barePath(path));
}
