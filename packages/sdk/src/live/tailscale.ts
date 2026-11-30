import { asSdkError, compile, SdkError, TailscaleStatusType } from "@nyte-ai/schema";
import type { Json, TailscaleStatus } from "@nyte-ai/schema";
import type { HostSocket } from "../wire/host-socket.ts";
import { listenerSet, sameJson } from "./store.ts";
import type { Join, Live } from "./store.ts";

export interface TailscaleView {
  readonly status: TailscaleStatus | null;
  readonly error: SdkError | null;
}

export interface TailscaleStore extends Live<TailscaleView> {
  close(): void;
}

export interface ServerTailscale {
  open(): TailscaleStore;
  status(): Promise<TailscaleStatus>;
  enable(input: {
    readonly hostname?: string;
    readonly allowTailnetMembers: boolean;
  }): Promise<TailscaleStatus>;
  disable(): Promise<TailscaleStatus>;
  login(): Promise<TailscaleStatus>;
  logout(): Promise<TailscaleStatus>;
}

const statuses = compile(TailscaleStatusType);

const STATUS = "server.tailscale.status";

const UNREADABLE = "The server sent a Tailscale status this client can't read.";

export function serverTailscale(input: {
  readonly join: Join;
  readonly ready: () => Promise<HostSocket>;
}): ServerTailscale {
  const command = async (method: string, payload: Json): Promise<TailscaleStatus> =>
    readStatus(await (await input.ready()).call(method, payload));

  return {
    open: () => openTailscaleStore(input.join),
    status: () => command(STATUS, {}),
    enable: ({ hostname, allowTailnetMembers }) =>
      command("server.tailscale.enable", {
        ...(hostname === undefined ? {} : { hostname }),
        allow_tailnet_members: allowTailnetMembers,
      }),
    disable: () => command("server.tailscale.disable", {}),
    login: () => command("server.tailscale.login", {}),
    logout: () => command("server.tailscale.logout", {}),
  };
}

function openTailscaleStore(join: Join): TailscaleStore {
  const listeners = listenerSet();
  let view: TailscaleView = { status: null, error: null };
  let attached: HostSocket | null = null;
  let stop: (() => void) | null = null;

  const show = (next: TailscaleView): void => {
    if (next.error === view.error && sameJson(next.status, view.status)) return;
    view = next;
    listeners.notify();
  };

  const read = (value: Json): void =>
    show(
      statuses.Check(value)
        ? { status: statuses.Decode(value), error: null }
        : { status: view.status, error: new SdkError("internal", UNREADABLE) },
    );

  const leave = join("server/tailscale", {
    attach(socket) {
      attached = socket;
      let pushed = false;

      stop =
        socket.control?.onEvent((event) => {
          if (event.tailscale === undefined) return;
          pushed = true;
          read(event.tailscale);
        }) ?? null;

      socket.call(STATUS, {}).then(
        (answer) => {
          if (attached === socket && !pushed) read(answer);
        },
        (error: unknown) => {
          if (attached === socket && !pushed) {
            show({ status: view.status, error: asSdkError(error) });
          }
        },
      );
    },
    detach() {
      attached = null;
      stop?.();
      stop = null;
    },
  });

  return {
    subscribe: listeners.subscribe,
    snapshot: () => view,
    close() {
      leave();
      listeners.clear();
    },
  };
}

function readStatus(value: Json): TailscaleStatus {
  if (!statuses.Check(value)) throw new SdkError("internal", UNREADABLE);

  return statuses.Decode(value);
}
