import type { Connection } from "@nyte-ai/sdk/connect";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";
import type { DocumentHandle } from "./document-handle.ts";
import { baseName } from "./format.ts";

interface Held {
  readonly unsaved: DocumentHandle["unsaved"];
  readonly deleted: DocumentHandle["deleted"];
  readonly ask: Pick<DocumentHandle["ask"], "save">;
}

/**
 * Writes every file of the folder with unsaved text, also those no tab shows. A file that was deleted
 * stays deleted: only a save of that file alone makes it again.
 */
export async function saveAll({
  connection,
  folder,
  opened,
}: {
  readonly connection: Pick<Connection, "call" | "supports">;
  readonly folder: string;
  /** The documents that are open, by their pane and path. */
  readonly opened: ReadonlyMap<string, Held>;
}): Promise<void> {
  const open = new Map(
    [...opened].map(([slot, document]) => [slot.slice(slot.indexOf("\0") + 1), document]),
  );
  const saves = [...open.values()]
    .filter((document) => document.unsaved() && !document.deleted())
    .map((document) => document.ask.save());

  if (connection.supports("documents.states")) {
    const { documents } = await connection
      .call("documents.states", { folder })
      .catch(() => ({ documents: [] }));

    for (const { path, disk, dirty } of documents) {
      if (dirty !== true || disk === "absent" || open.has(path)) continue;
      saves.push(
        connection.call("documents.save", { folder, path }).then(
          () => undefined,
          (cause: unknown) => {
            toast.add({
              type: "error",
              title: `Couldn’t save ${baseName(path)}`,
              description: errorMessage(cause),
            });
          },
        ),
      );
    }
  }
  await Promise.all(saves);
}
