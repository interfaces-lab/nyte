import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Params } from "@nyte-ai/sdk/server";
import type { Static } from "typebox";
import { Compile } from "typebox/compile";
import type { ShellBridge, ShellKeptText } from "../../shared/bridge-contract.ts";
import { KeptTextSchema } from "../../shared/kept-text.ts";
import { alongWith, rejoinText, serverTexts, takesBase, tellBothStay } from "./rejoin-text.ts";
import type { UnsavedText } from "./rejoin-text.ts";
import { documentEdits } from "./remote-edits.ts";

const KEY = "nyte.desktop.unsaved-text.v1:";

const NO_FILE: ReadonlySet<string> = new Set(["bad_request", "not_found"]);

const keptTextValidator = Compile(KeptTextSchema);

export type KeptText = Readonly<Static<typeof KeptTextSchema>>;

type OnlyCopy = () => (UnsavedText & Pick<KeptText, "folder" | "path" | "id">) | undefined;

const holders = new Map<OnlyCopy, string>();

/** Has the text kept when the page goes while it is the only copy, until the answer is called. */
export function holdText(onlyCopy: OnlyCopy): () => void {
  holders.set(onlyCopy, crypto.randomUUID());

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
  const address: Params<"documents.read"> = {
    folder: kept.folder,
    path: kept.path,
    ...(kept.id !== undefined && { id: kept.id }),
  };

  for (;;) {
    const latest = await connection.call("documents.read", address);
    const next = rejoinText(kept, latest, {
      server: serverTexts(connection.state.get()),
      takesBase: takesBase(connection),
      live: false,
    });

    address.path = latest.path ?? address.path;
    if (latest.id !== undefined) address.id = latest.id;
    if (next.text === latest.text) return;
    try {
      await connection.call("documents.change", {
        ...address,
        version: latest.version,
        changes: documentEdits(latest.text, next.text),
        ...alongWith(connection, next),
      });
      if (next.both) tellBothStay(address.path);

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
 * away, and gives what was kept to the server once it is there, also what the app kept on disk. What
 * the server doesn't take stays kept for the next time, and so do the texts that fit when the storage
 * is full. Text whose file can't be opened any more is set aside. Call it before what closes the
 * connection as the page goes. It answers with what tells the text that only this page has.
 */
export function keepUnsavedText(
  connection: Connection,
  {
    storage = window.localStorage,
    locks = navigator.locks,
    app,
  }: {
    readonly storage?: Storage;
    readonly app?: Pick<ShellBridge, "keptTexts" | "dropKeptText" | "setAsideText">;
    readonly locks?: { request: (name: string, work: () => Promise<void>) => Promise<unknown> };
  } = {},
): () => readonly ShellKeptText[] {
  let store: string | undefined;

  const learnStore = (): void => {
    const state = connection.state.get();

    if (state.kind === "open") store = state.server.id;
  };

  window.addEventListener("pagehide", () => {
    for (const [onlyCopy, id] of holders) {
      const kept = onlyCopy();

      if (kept === undefined) continue;
      try {
        storage.setItem(`${KEY}${id}`, JSON.stringify({ ...kept, store }));
      } catch {
        continue;
      }
    }
  });

  const giveKept = async (): Promise<void> => {
    const onDisk = (await app?.keptTexts().catch(() => [])) ?? [];
    const kept = [
      ...onDisk.map(({ id, stored }) => ({ stored, remove: async () => app?.dropKeptText(id) })),
      ...Object.keys(storage)
        .filter((key) => key.startsWith(KEY))
        .map((key) => ({
          stored: storage.getItem(key) ?? "",
          remove: async () => storage.removeItem(key),
        })),
    ].map(({ stored, remove }) => ({ text: parseKept(stored), remove }));

    for (const { text, remove } of kept) if (text === undefined) await remove();

    // WARNING: what the last server had goes first, for a text that went on from it to be merged from there.
    const texts = kept
      .flatMap(({ text, remove }) => (text === undefined ? [] : [{ text, remove }]))
      .filter(({ text }) => text.store === undefined || text.store === store)
      .toSorted((one, two) => Number(typedOn(one.text)) - Number(typedOn(two.text)));

    for (const { text, remove } of texts) {
      try {
        await giveBack(connection, text);
        await remove();
      } catch (cause) {
        const why = cause instanceof ServerError && NO_FILE.has(cause.code) && cause.message;

        if (app === undefined || why === false) continue;
        // WARNING: the owner's answer may take long, and the other windows wait for this work.
        void app
          .setAsideText({ path: `${text.folder}/${text.path}`, text: text.text, why })
          .then(remove)
          .catch(() => undefined);
      }
    }
  };

  const giveAll = (): void => {
    learnStore();
    if (connection.state.get().kind !== "open") return;
    if (app === undefined && !Object.keys(storage).some((key) => key.startsWith(KEY))) return;
    // WARNING: every window of the app reads the same storage.
    void locks.request(KEY, giveKept);
  };

  connection.state.subscribe(giveAll);
  giveAll();

  return () =>
    [...holders.keys()].flatMap((onlyCopy) => {
      const text = onlyCopy();

      return text === undefined ? [] : [{ ...text, store }];
    });
}

function typedOn(kept: KeptText): boolean {
  return kept.text !== kept.held;
}
