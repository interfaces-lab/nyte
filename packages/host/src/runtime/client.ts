import { Buffer } from "node:buffer";
import { setTimeout as sleep } from "node:timers/promises";
import {
  API_MIN_REVISION,
  API_REVISION,
  answersOnce,
  asId,
  compile,
  decodeInput,
  HELLO_MAX_BYTES,
  HelloFrameType,
  namesOperation,
  OPERATIONS,
  SdkError,
  SOCKET_LIMITS,
  withJson,
} from "@nyte-ai/schema";
import type {
  Activation,
  Authority,
  ClientId,
  Json,
  PrincipalId,
  RefusedFrame,
  Seq,
  SessionChange,
  SessionId,
  SessionsChange,
  WelcomeFrame,
} from "@nyte-ai/schema";
import type { Connection } from "@nyte-ai/core";
import type { ServerHost, SessionAttachment, StreamingPart } from "@nyte-ai/core/server";
import type { Binding } from "../serve/binding.ts";
import { matchBuild } from "../serve/build-match.ts";
import type { HostBuild } from "../serve/build-match.ts";
import { sharedClients } from "../serve/clients.ts";
import type { HostEvent, PerformEvent } from "../serve/clients.ts";
import { callBinding } from "./operations.ts";

export interface RuntimePeer {
  readonly connection: Connection;
  readonly binding: Binding;
  readonly principal: PrincipalId;
  readonly authority: ReadonlySet<Authority>;
  readonly server: ServerHost;
  readonly build: HostBuild;
}

export type ClientFrame = EventOut | TextOut;

type TextOut =
  | { readonly c: "t"; readonly part: string; readonly run: string | null; readonly progress: Json }
  | {
      readonly c: "t";
      readonly part: string;
      readonly run: string | null;
      readonly version: number;
      readonly text?: string;
      readonly append?: string;
    };

export interface ClientSession {
  call(op: string, input: Json, signal: AbortSignal): Promise<Json>;
  close(): void;
}

type TextEntry =
  | {
      readonly kind: "text";
      readonly part: string;
      readonly run: string | null;
      readonly version: number;
      readonly whole: boolean;
      readonly body: string;
    }
  | {
      readonly kind: "progress";
      readonly part: string;
      readonly run: string | null;
      readonly progress: Json;
    };

type EventOut =
  | PerformEvent
  | HostEvent
  | {
      readonly c: "e";
      readonly type: "event";
      readonly scope: string;
      readonly seq: Seq;
      readonly kind: "change";
      readonly tables: SessionChange["tables"];
      readonly paths: SessionChange["paths"];
    }
  | {
      readonly c: "e";
      readonly type: "event";
      readonly scope: string;
      readonly seq: null;
      readonly kind: "live";
      readonly activation: Activation;
    }
  | {
      readonly c: "e";
      readonly type: "event";
      readonly scope: "host";
      readonly seq: number;
      readonly kind: "change";
      readonly tables: SessionsChange["tables"];
    }
  | {
      readonly c: "e";
      readonly type: "event";
      readonly scope: "host";
      readonly seq: null;
      readonly kind: "status";
      readonly version: string;
      readonly startedAt: number;
      readonly listeners: readonly string[];
    };

interface Subscription {
  readonly attachment: SessionAttachment | null;
  readonly sent: Map<string, StreamingPart>;
  readonly progress: Map<string, string>;
  release(): void;
}

const GATHER_MS = 8;

const PUSH_MS = 33;

const SESSIONS_PUSH_MS = 250;

const MAX_JSON_BYTES_PER_UNIT = 3;

const hellos = compile(withJson(HelloFrameType));

export function greetClient(
  peer: RuntimePeer,
  hello: Json,
  emit: (frame: ClientFrame, raw?: string) => void,
):
  | { readonly session: ClientSession; readonly welcome: WelcomeFrame }
  | { readonly refused: RefusedFrame } {
  const helloText = JSON.stringify(hello);

  if (
    (helloText.length * MAX_JSON_BYTES_PER_UNIT > HELLO_MAX_BYTES &&
      Buffer.byteLength(helloText) > HELLO_MAX_BYTES) ||
    !hellos.Check(hello)
  ) {
    throw new SdkError("invalid", "A hello is a hello frame of at most 64 KB.");
  }

  const match = matchBuild(peer.build, hello, peer.authority);

  if ("reason" in match) return { refused: { c: "e", type: "refused", ...match } };

  const clients = sharedClients(peer.server);
  const id = asId<"client">(crypto.randomUUID());
  const session = openClientSession(peer, id, emit);

  const membership = clients.join({
    row: {
      id,
      principal: peer.principal,
      kind: hello.client.kind,
      name: hello.client.name,
      version: hello.client.version,
      actions: hello.client.actions,
      since: Date.now(),
    },
    deliver: (event) => emit(event),
  });

  session.membership = membership;

  return {
    session,
    welcome: {
      c: "e",
      type: "welcome",
      api_revision: Math.min(API_REVISION, hello.api_revision),
      api_min_revision: API_MIN_REVISION,
      api_server_revision: API_REVISION,
      host_id: peer.connection.hostId,
      client_id: id,
      version: peer.build.version,
      startedAt: peer.server.startedAt,
      match,
      limits: SOCKET_LIMITS,
    },
  };
}

type Membership = ReturnType<ReturnType<typeof sharedClients>["join"]>;

function openClientSession(
  peer: RuntimePeer,
  id: ClientId,
  emit: (frame: ClientFrame, raw?: string) => void,
): ClientSession & { membership: Membership | null } {
  const clients = sharedClients(peer.server);
  const subscriptions = new Map<string, Subscription>();
  const joining = new Map<string, Promise<void>>();
  const unsent = new Set<() => void>();
  let pushing: ReturnType<typeof setTimeout> | null = null;
  let pushed = 0;
  let textOpen = false;
  let closed = false;

  const event = (frame: EventOut): void => {
    if (!closed) emit(frame, JSON.stringify(frame));
  };

  const sendText = (entry: TextEntry): void => {
    if (closed) return;

    if (entry.kind === "progress") {
      emit({ c: "t" as const, part: entry.part, run: entry.run, progress: entry.progress });

      return;
    }
    const head = { c: "t" as const, part: entry.part, run: entry.run, version: entry.version };
    emit(entry.whole ? { ...head, text: entry.body } : { ...head, append: entry.body });
  };

  const push = (): void => {
    if (pushing !== null) clearTimeout(pushing);
    pushing = null;

    if (unsent.size === 0) return;
    pushed = Date.now();
    const sends = [...unsent];
    unsent.clear();

    for (const send of sends) send();
  };

  const gather = (send: () => void): void => {
    unsent.add(send);

    if (pushing !== null || closed) return;
    pushing = setTimeout(push, Math.max(GATHER_MS, pushed + PUSH_MS - Date.now()));
  };

  const stream = (subscription: Subscription): void => {
    if (!textOpen || subscription.attachment === null) return;
    const kept = subscription.sent.size > 0 ? new Set<string>() : null;

    for (const part of subscription.attachment.streaming()) {
      kept?.add(part.part);
      const previous = subscription.sent.get(part.part);

      if (previous !== undefined && previous.version === part.version) continue;
      subscription.sent.set(part.part, part);

      const appended =
        previous !== undefined &&
        part.version > previous.version &&
        part.markdown.startsWith(previous.markdown);

      const body = appended ? part.markdown.slice(previous.markdown.length) : part.markdown;

      if (!appended || body !== "") {
        sendText({
          kind: "text",
          part: part.part,
          run: part.run,
          version: part.version,
          whole: !appended,
          body,
        });
      }
    }

    if (kept !== null) {
      for (const part of subscription.sent.keys()) {
        if (!kept.has(part)) subscription.sent.delete(part);
      }
    }

    const running = subscription.progress.size > 0 ? new Set<string>() : null;

    for (const entry of subscription.attachment.progress()) {
      running?.add(entry.part);
      const progress = JSON.stringify(entry.progress);

      if (subscription.progress.get(entry.part) === progress) continue;
      subscription.progress.set(entry.part, progress);
      sendText({ kind: "progress", part: entry.part, run: entry.run, progress: entry.progress });
    }

    if (running !== null) {
      for (const part of subscription.progress.keys()) {
        if (!running.has(part)) subscription.progress.delete(part);
      }
    }
  };

  const attachSession = async (scope: string, session: SessionId): Promise<void> => {
    await peer.connection.session(session).info();
    const attachment = peer.server.wire.attach(session, peer.principal);

    try {
      await attachment.ready();
    } catch (error) {
      attachment.release();

      throw error;
    }

    if (closed || !joining.has(scope) || subscriptions.has(scope)) {
      attachment.release();

      return;
    }

    let cursor = attachment.cursor();
    let activation = attachment.activation();

    const live = (current: Activation): void =>
      event({
        c: "e",
        type: "event",
        scope,
        seq: null,
        kind: "live",
        activation: current,
      });

    const changed = (): void => {
      const reached = attachment.cursor();

      if (reached.mark !== cursor.mark) {
        const change = attachment.changesAfter(cursor);
        cursor = reached;

        if (Object.keys(change.tables).length > 0 || change.paths.length > 0) {
          event({
            c: "e",
            type: "event",
            scope,
            seq: change.seq,
            kind: "change",
            tables: change.tables,
            paths: change.paths,
          });
        }
      }

      const now = attachment.activation();

      if (!sameActivation(now, activation)) {
        activation = now;
        live(now);
      }

      stream(subscription);
    };

    const unsubscribe = attachment.subscribe(() => gather(changed));

    const subscription: Subscription = {
      attachment,
      sent: new Map(),
      progress: new Map(),
      release() {
        unsubscribe();
        unsent.delete(changed);
        attachment.release();
      },
    };

    subscriptions.set(scope, subscription);
    live(activation);
    stream(subscription);
  };

  const observeHost = async (): Promise<void> => {
    const feed = peer.server.wire.sessions(peer.principal)[Symbol.asyncIterator]();
    const first = await feed.next();

    if (closed || !joining.has("host") || subscriptions.has("host") || first.done === true) {
      void feed.return?.();

      return;
    }

    event({
      c: "e",
      type: "event",
      scope: "host",
      seq: null,
      kind: "live",
      clients: clients.rows(),
    });
    event({
      c: "e",
      type: "event",
      scope: "host",
      seq: null,
      kind: "status",
      version: peer.server.version,
      startedAt: peer.server.startedAt,
      listeners: [],
    });

    const stop = clients.observe((frame) => event(frame));

    subscriptions.set("host", {
      attachment: null,
      sent: new Map(),
      progress: new Map(),
      release() {
        stop();
        void feed.return?.();
      },
    });
    void forwardSessions(feed);
  };

  const forwardSessions = async (feed: AsyncIterator<SessionsChange>): Promise<void> => {
    for (;;) {
      const next = await feed.next();

      if (next.done === true) return;
      event({
        c: "e",
        type: "event",
        scope: "host",
        seq: next.value.seq,
        kind: "change",
        tables: next.value.tables,
      });
      await sleep(SESSIONS_PUSH_MS, undefined, { ref: false });
    }
  };

  const listenAsClient = (): void => {
    const membership = session.membership;

    if (membership === null) return;
    subscriptions.set(`client/${id}`, {
      attachment: null,
      sent: new Map(),
      progress: new Map(),
      release: () => membership.listen(false),
    });
    membership.listen(true);
  };

  const start = async (target: ReturnType<typeof readScope>): Promise<void> => {
    if (target.kind === "session") return attachSession(target.scope, target.session);

    if (target.kind === "host") return observeHost();
    listenAsClient();
  };

  const join = (target: ReturnType<typeof readScope>): Promise<void> => {
    if (subscriptions.has(target.scope)) return Promise.resolve();
    const known = joining.get(target.scope);

    if (known !== undefined) return known;

    const joined = start(target).finally(() => {
      if (joining.get(target.scope) === joined) joining.delete(target.scope);
    });

    joining.set(target.scope, joined);

    return joined;
  };

  const subscribed = async (scope: string): Promise<void> => {
    await joining.get(scope)?.catch(() => undefined);
  };

  const unsubscribe = (scopes: readonly string[]): void => {
    for (const scope of scopes) {
      subscriptions.get(scope)?.release();
      subscriptions.delete(scope);
      joining.delete(scope);
    }
  };

  const openText = (): void => {
    textOpen = true;

    for (const subscription of subscriptions.values()) {
      subscription.sent.clear();
      subscription.progress.clear();
      stream(subscription);
    }
  };

  const reply = (input: Json): void => {
    const answer = decodeInput("client.reply", input);

    if ((answer.result === undefined) === (answer.error === undefined)) {
      throw new SdkError("invalid", "A reply carries exactly one of result and error.");
    }

    clients.reply(
      id,
      answer.call,
      answer.error === undefined
        ? { kind: "result", result: answer.result ?? null }
        : { kind: "error", code: answer.error.code, message: answer.error.message },
    );
  };

  const call = async (op: string, input: Json, signal: AbortSignal): Promise<Json> => {
    if (!namesOperation(op) || !answersOnce(op)) {
      throw new SdkError("unknown", `No call answers ${op}.`);
    }
    const needed = OPERATIONS[op].authority;

    if (!peer.authority.has(needed)) {
      throw new SdkError("denied", `${op} needs ${needed} authority.`);
    }

    switch (op) {
      case "events.subscribe":
        await Promise.all(decodeInput(op, input).scopes.map((scope) => join(readScope(scope, id))));

        return null;
      case "events.unsubscribe":
        unsubscribe(decodeInput(op, input).scopes);

        return null;
      case "client.perform":
        return clients.perform({ client: id, principal: peer.principal }, decodeInput(op, input));
      case "client.reply":
        reply(input);

        return null;
      case "text.open":
        decodeInput(op, input);
        openText();

        return null;
      case "head.read":
      case "part.read":
        await subscribed(`session/${decodeInput(op, input).session}`);
        break;
      case "sessions.read":
        await subscribed("host");
        break;
      default:
        break;
    }

    const output = await callBinding(peer.binding, op, input, { body: null, signal });
    push();

    return output;
  };

  const session: ClientSession & { membership: Membership | null } = {
    membership: null,
    call,
    close() {
      if (closed) return;
      closed = true;
      unsent.clear();

      if (pushing !== null) clearTimeout(pushing);

      for (const subscription of subscriptions.values()) subscription.release();
      subscriptions.clear();
      session.membership?.leave();
    },
  };

  return session;
}

function sameActivation(left: Activation, right: Activation): boolean {
  if (left === right) return true;

  if (left.kind !== right.kind) return false;

  switch (left.kind) {
    case "active":
    case "inactive":
      return true;
    case "unavailable":
      return (
        right.kind === "unavailable" &&
        left.reason === right.reason &&
        left.workspace === right.workspace
      );
    case "failed":
      return right.kind === "failed" && left.message === right.message;
  }
}

function readScope(
  scope: string,
  client: ClientId,
):
  | { readonly kind: "host"; readonly scope: string }
  | { readonly kind: "session"; readonly scope: string; readonly session: SessionId }
  | { readonly kind: "client"; readonly scope: string } {
  if (scope === "host") return { kind: "host", scope };

  if (scope.startsWith("session/")) {
    return { kind: "session", scope, session: asId<"session">(scope.slice("session/".length)) };
  }

  if (scope === `client/${client}`) return { kind: "client", scope };

  throw new SdkError(
    "denied",
    `A client may subscribe only to its own client scope, not ${scope}.`,
  );
}
