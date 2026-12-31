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

/** Keeps the page's unsaved text when the page goes, then closes the connection that keeping reads. */
export function keepUnsavedTextThenClose(connection: Connection, app: ShellBridge): void {
  app.onKeptTextAsk(keepUnsavedText(connection, { app }));
  window.addEventListener("pagehide", () => connection.close());
}

/** Keeps unsaved text that only this page has when the page goes, and gives it to the server once it is there. */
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

  const giveKeptWhileWindowsWait = async (): Promise<void> => {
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

    const texts = kept
      .flatMap(({ text, remove }) => (text === undefined ? [] : [{ text, remove }]))
      .filter(({ text }) => text.store === undefined || text.store === store)
      .toSorted((one, two) => heldBeforeTypedOn(one.text, two.text));

    for (const { text, remove } of texts) {
      try {
        await giveBack(connection, text);
        await remove();
      } catch (cause) {
        const why = cause instanceof ServerError && NO_FILE.has(cause.code) && cause.message;

        if (app === undefined || why === false) continue;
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
    void locks.request(KEY, giveKeptWhileWindowsWait);
  };

  connection.state.subscribe(giveAll);
  giveAll();

  return () =>
    [...holders.keys()].flatMap((onlyCopy) => {
      const text = onlyCopy();

      return text === undefined ? [] : [{ ...text, store }];
    });
}

function heldBeforeTypedOn(one: KeptText, two: KeptText): number {
  return Number(one.text !== one.held) - Number(two.text !== two.held);
}
