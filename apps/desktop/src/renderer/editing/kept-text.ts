import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Compile } from "typebox/compile";
import { rejoinText } from "./rejoin-text.ts";
import { documentEdits } from "./remote-edits.ts";

const KEY = "nyte.desktop.unsaved-text.v1:";

const KeptTextSchema = Type.Object({
  folder: Type.String(),
  path: Type.String(),
  base: Type.Optional(Type.String()),
  text: Type.String(),
});

const keptTextValidator = Compile(KeptTextSchema);

export type KeptText = Readonly<Static<typeof KeptTextSchema>>;

type OnlyCopy = () => KeptText | undefined;

const holders = new Set<OnlyCopy>();

/** Has the text kept when the page goes while it is the only copy, until the answer is called. */
export function holdText(onlyCopy: OnlyCopy): () => void {
  holders.add(onlyCopy);

  return () => holders.delete(onlyCopy);
}

function parseKept(stored: string): KeptText | undefined {
  try {
    const found: unknown = JSON.parse(stored);

    return keptTextValidator.Check(found) ? found : undefined;
  } catch {
    return undefined;
  }
}

async function giveBack(connection: Connection, kept: KeptText): Promise<void> {
  const { base, text, ...address } = kept;

  for (;;) {
    const latest = await connection.call("documents.read", address);
    const next = rejoinText({ base: base ?? latest.text, text }, latest);

    if (next.text === latest.text) return;
    try {
      await connection.call("documents.change", {
        ...address,
        version: latest.version,
        changes: documentEdits(latest.text, next.text),
        ...(next.base !== undefined && connection.supports("documents.change", "base")
          ? { base: next.base }
          : {}),
      });

      return;
    } catch (cause) {
      const again =
        cause instanceof ServerError && (cause.code === "conflict" || cause.code === "unknown");

      if (!again) throw cause;
    }
  }
}

/**
 * Keeps unsaved text that only this page has when the page goes, as in a reload while the server is
 * away, and gives what was kept to the server once it is there. What the server doesn't take stays
 * kept for the next time, and so do the texts that fit when the storage is full. Call it before what
 * closes the connection as the page goes.
 */
export function keepUnsavedText(
  connection: Connection,
  storage: Storage = window.localStorage,
): void {
  const giving = new Set<string>();

  window.addEventListener("pagehide", () => {
    for (const onlyCopy of holders) {
      const kept = onlyCopy();

      if (kept === undefined) continue;
      try {
        storage.setItem(`${KEY}${kept.folder}\0${kept.path}`, JSON.stringify(kept));
      } catch {
        continue;
      }
    }
  });

  const give = async (key: string): Promise<void> => {
    const stored = storage.getItem(key);

    if (stored === null || giving.has(key)) return;
    const kept = parseKept(stored);

    giving.add(key);
    try {
      if (kept !== undefined) await giveBack(connection, kept);
      if (storage.getItem(key) === stored) storage.removeItem(key);
    } finally {
      giving.delete(key);
    }
  };

  const giveAll = (): void => {
    if (connection.state.get().kind !== "open") return;
    for (const key of Object.keys(storage)) {
      if (key.startsWith(KEY)) give(key).catch(() => undefined);
    }
  };

  connection.state.subscribe(giveAll);
  giveAll();
}
