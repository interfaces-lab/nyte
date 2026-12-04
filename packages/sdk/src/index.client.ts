export { connect, connectKnown } from "./connect.ts";

export type {
  ClientConnectOptions,
  ClientConnection,
  HostClient,
  KnownHostOptions,
} from "./connect.ts";

export type { RefusedSend, RefusedSends } from "./send/journal.ts";

export type { JournalStorage } from "./send/stored.ts";

export { headView } from "./view/head-view.ts";

export type { HeadView } from "./view/head-view.ts";

export { streamedText } from "./view/streamed-text.ts";

export type { StreamedText } from "./view/streamed-text.ts";

export type { LinkState } from "./live/link.ts";

export type { ActionHandler, Requester, TextUpdate } from "./live/host-connection.ts";

export type { OpenWireSocket, WireSocket } from "./wire/control.ts";

export { openHostSocket } from "./wire/host-socket.ts";

export type { HostSocket, SocketEvent } from "./wire/host-socket.ts";

export type { ClientsStore } from "./live/clients.ts";

export type { ServerTailscale, TailscaleStore, TailscaleView } from "./live/tailscale.ts";

export type { SessionsStore, SessionsSnapshot, SessionsWindow } from "./live/sessions.ts";

export type { HeadRows, HeadSnapshot, HeadStore } from "./live/head.ts";

export type { Chat, ChatDelivered, ChatOptions, ChatSend, ChatSnapshot } from "./live/chat.ts";

export type { PartSnapshot, PartStore } from "./live/part.ts";

export type { Freshness, Live } from "./live/store.ts";

export { languageDocument } from "./view/language-document.ts";

export type { LanguageDocument } from "./view/language-document.ts";

export * from "./surface.ts";
