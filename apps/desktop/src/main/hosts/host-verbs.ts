import { BrowserWindow, ipcMain } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent } from "electron";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { IdChat } from "@nyte-ai/sdk/server";
import { errorMessage } from "../../shared/error-message.ts";
import { HOSTS_CHANNELS } from "../../shared/hosts-contract.ts";
import type { HostPick, HostsStart, PairingEnd } from "../../shared/hosts-contract.ts";
import { ignoreUntrusted, refuseUntrusted, trustedSender } from "../trusted-sender.ts";
import type { Hosts, ServerRoute } from "./hosts.ts";
import { bring, changesHere, clone, land, moveChat } from "./moves.ts";

export interface HostVerbsOptions {
  readonly hosts: Hosts;
  /** This machine's server, once the app follows it. */
  readonly here: () => ServerRoute;
  /** Loads the server at an origin in the window. */
  readonly show: (window: BrowserWindow, origin: string, chat?: string) => void;
  /** Takes the windows off an origin that is gone. */
  readonly removed: (origin: string) => Promise<void>;
}

const strict = <P extends Parameters<typeof Type.Object>[0]>(properties: P) =>
  Type.Object(properties, { additionalProperties: false });
const nonEmpty = Type.String({ minLength: 1 });
const chatId = Type.Unsafe<IdChat>(Type.String({ pattern: "^chat_" }));
const hostPick = Type.Union([nonEmpty, Type.Null()]);

const INPUTS = {
  text: Compile(nonEmpty),
  preference: Compile(Type.Tuple([Type.String({ pattern: "^nyte[.:]" }), Type.String()])),
  show: Compile(Type.Tuple([hostPick, Type.Optional(chatId)])),
  bring: Compile(strict({ chat: chatId, from: nonEmpty, to: nonEmpty })),
  moveChat: Compile(strict({ chat: chatId, folder: nonEmpty, host: hostPick })),
  clone: Compile(strict({ host: hostPick, url: nonEmpty, path: nonEmpty })),
  apply: Compile(strict({ move: nonEmpty, folder: nonEmpty })),
};

export function registerHostVerbs(options: HostVerbsOptions): () => void {
  const { hosts, here } = options;
  const preferences = new Map<string, string>();
  const pairings = new Map<number, AbortController>();

  const findRoute = (event: IpcMainInvokeEvent): ServerRoute =>
    hosts.at(URL.parse(event.sender.getURL())?.origin) ?? here();

  const routeTo = async (host: HostPick): Promise<ServerRoute> =>
    host === null ? here() : hosts.route(host);

  const start = (event: IpcMainEvent, origin: unknown): void => {
    const asks = trustedSender(event);
    const route = asks && typeof origin === "string" ? hosts.at(origin) : undefined;
    const answer: HostsStart = {
      current: route?.host() ?? null,
      preferences: asks && preferences.size > 0 ? Object.fromEntries(preferences) : null,
    };

    // WARNING: the page blocks on this answer, so every sender gets one.
    event.returnValue = answer;
  };

  const sharePreference = ignoreUntrusted((event, ...input: unknown[]) => {
    if (!INPUTS.preference.Check(input)) return;
    const [key, value] = input;

    if (preferences.get(key) === value) return;
    preferences.set(key, value);
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.webContents.id !== event.sender.id) {
        window.webContents.send(HOSTS_CHANNELS.onPreference, key, value);
      }
    }
  });

  const cancelPairing = ignoreUntrusted((event) => pairings.get(event.sender.id)?.abort());

  const pair = async (event: IpcMainInvokeEvent, link: unknown): Promise<PairingEnd> => {
    const text = INPUTS.text.Parse(link);
    const { sender } = event;
    const asking = new AbortController();
    const cancel = (): void => asking.abort();

    pairings.get(sender.id)?.abort();
    pairings.set(sender.id, asking);
    sender.once("destroyed", cancel);

    try {
      return await hosts.pair(
        text,
        (step) => {
          if (!sender.isDestroyed()) sender.send(HOSTS_CHANNELS.onPairing, step);
        },
        asking.signal,
      );
    } catch (cause) {
      return { kind: "failed", message: errorMessage(cause) };
    } finally {
      if (pairings.get(sender.id) === asking) pairings.delete(sender.id);
      if (!sender.isDestroyed()) sender.off("destroyed", cancel);
    }
  };

  const handlers: Readonly<
    Record<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>
  > = {
    [HOSTS_CHANNELS.list]: () => hosts.list(),
    [HOSTS_CHANNELS.show]: async (event, ...input) => {
      const [host, chat] = INPUTS.show.Parse(input);
      const window = BrowserWindow.fromWebContents(event.sender);
      const { proxy } = await routeTo(host);

      if (window !== null && !window.isDestroyed()) options.show(window, proxy.origin, chat);
    },
    [HOSTS_CHANNELS.pair]: pair,
    [HOSTS_CHANNELS.remove]: async (_event, id) => {
      const origin = await hosts.remove(INPUTS.text.Parse(id));

      if (origin !== undefined) await options.removed(origin);
    },
    [HOSTS_CHANNELS.changesHere]: (event, folder) =>
      changesHere(here(), findRoute(event), INPUTS.text.Parse(folder)),
    [HOSTS_CHANNELS.bring]: (event, input) =>
      bring(here(), findRoute(event), INPUTS.bring.Parse(input)),
    [HOSTS_CHANNELS.moveChat]: async (event, input) => {
      const { host, ...move } = INPUTS.moveChat.Parse(input);

      return moveChat(findRoute(event), await routeTo(host), move);
    },
    [HOSTS_CHANNELS.clone]: async (_event, input) => {
      const { host, ...from } = INPUTS.clone.Parse(input);

      await clone(await routeTo(host), from);
    },
    [HOSTS_CHANNELS.land]: (event, folder) =>
      land(findRoute(event), here(), INPUTS.text.Parse(folder)),
    [HOSTS_CHANNELS.apply]: (_event, input) => {
      const { move: id, folder } = INPUTS.apply.Parse(input);

      return here().connection.call("moves.apply", { id, folder });
    },
  };

  ipcMain.on(HOSTS_CHANNELS.start, start);
  ipcMain.on(HOSTS_CHANNELS.sharePreference, sharePreference);
  ipcMain.on(HOSTS_CHANNELS.cancelPairing, cancelPairing);
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, refuseUntrusted(handler));
  }

  return () => {
    for (const asking of pairings.values()) asking.abort();
    ipcMain.off(HOSTS_CHANNELS.start, start);
    ipcMain.off(HOSTS_CHANNELS.sharePreference, sharePreference);
    ipcMain.off(HOSTS_CHANNELS.cancelPairing, cancelPairing);
    for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
  };
}
