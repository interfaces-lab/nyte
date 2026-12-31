import { join } from "node:path";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ipcMain } from "electron";
import type { BrowserWindow } from "electron";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import { KEPT_TEXT_CHANNEL, SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type { ShellKeptText } from "../shared/bridge-contract.ts";
import { KeptTextSchema } from "../shared/kept-text.ts";
import { tellAside } from "./dialogs.ts";
import { keptFiles, sweepPartial } from "./kept-files.ts";
import { setAside, setAsideLost } from "./set-aside.ts";
import { ignoreUntrusted, refuseUntrusted } from "./trusted-sender.ts";
import { keepWhile } from "./unsaved-files.ts";
import type { MayLose, WindowTexts } from "./unsaved-files.ts";

const ANSWER_MS = 1000;

const keptTexts = Compile(Type.Array(KeptTextSchema));

const asideText = Compile(
  Type.Object({ path: Type.String(), text: Type.String(), why: Type.String() }),
);

let asks = 0;

/** Asks the windows for the unsaved text they alone have. `silent` says that one didn't tell in time. */
export async function askWindows(windows: readonly BrowserWindow[]): Promise<WindowTexts> {
  asks += 1;
  const ask = asks;
  const answers: ShellKeptText[] = [];
  const silent = new Set(windows.map((window) => window.webContents));
  const answered = Promise.withResolvers<void>();
  const hear = ignoreUntrusted((event, to: unknown, held: unknown) => {
    if (to !== ask || !keptTexts.Check(held) || !silent.delete(event.sender)) return;
    answers.push(...held);
    if (silent.size === 0) answered.resolve();
  });
  const timer = setTimeout(answered.resolve, ANSWER_MS);

  if (silent.size === 0) answered.resolve();
  ipcMain.on(KEPT_TEXT_CHANNEL, hear);
  for (const contents of silent) contents.send(SHELL_CHANNELS.onKeptTextAsk, ask);
  await answered.promise;
  clearTimeout(timer);
  ipcMain.off(KEPT_TEXT_CHANNEL, hear);

  return { texts: answers, silent: silent.size > 0 };
}

/**
 * Keeps the unsaved text that only a window has through what closes it. `handOut` gives the windows
 * what is kept, for them to give the server, and takes what no file can have any more. `follow` finds
 * such text in each server that starts.
 */
export function keepUnsavedText({
  windows,
  folder,
}: {
  /** The windows that may have a file open. */
  readonly windows: () => readonly BrowserWindow[];
  readonly folder: string;
}) {
  const files = keptFiles(folder);
  const aside = setAside(join(folder, "set-aside"), tellAside);

  return {
    handOut: (): void => {
      sweepPartial(folder);
      ipcMain.handle(
        SHELL_CHANNELS.keptTexts,
        refuseUntrusted(() => files.list()),
      );
      ipcMain.handle(
        SHELL_CHANNELS.dropKeptText,
        refuseUntrusted((_event, id: unknown) =>
          typeof id === "string" ? files.drop(id) : undefined,
        ),
      );
      ipcMain.handle(
        SHELL_CHANNELS.setAsideText,
        refuseUntrusted((_event, text: unknown) => aside(asideText.Parse(text))),
      );
    },
    follow: (connection: Connection): void => {
      let looked: string | undefined;

      const look = (): void => {
        const state = connection.state.get();

        if (state.kind !== "open" || state.server.started_at === looked) return;
        if (!connection.supports("documents.reload", "version")) return;
        looked = state.server.started_at;
        setAsideLost(connection, aside).catch((cause: unknown) =>
          console.error("Couldn't set aside unsaved text", cause),
        );
      };

      connection.state.subscribe(look);
      look();
    },
    keepWhile: (
      mayLose: MayLose,
      act = (): Promise<boolean> => Promise.resolve(true),
      affected = windows,
    ) => keepWhile({ windows: () => askWindows(affected()), files, mayLose }, act),
  };
}
