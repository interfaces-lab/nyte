import {
  API_MIN_REVISION,
  API_REVISION,
  isJsonObject,
  operationsDigest,
  SdkError,
} from "@nyte-ai/schema";
import type {
  ClientInfo,
  EventFrame,
  Json,
  JsonSchema,
  RefusedFrame,
  TextFrame,
  WelcomeFrame,
} from "@nyte-ai/schema";
import { events, refusals, texts, welcomes } from "@nyte-ai/schema/frame-checks";
import { openControl } from "./control.ts";
import type { ControlClient, OpenWireSocket } from "./control.ts";

export interface SocketClosed {
  readonly code: number;
  readonly reason: string;
  readonly refused: Pick<RefusedFrame, "reason" | "message"> | null;
}

export type SocketEvent = EventFrame & JsonSchema;

export interface HostSocket {
  readonly welcome: Promise<WelcomeFrame>;
  readonly closed: Promise<SocketClosed>;
  readonly control?: ControlClient;
  call(op: string, input: Json): Promise<Json>;
  onEvent(listener: (event: SocketEvent) => void): () => void;
  onText(listener: (frame: TextFrame) => void): () => void;
  probe(): Promise<void>;
  close(): void;
}

const IDLE_PROBE_MS = 30_000;

const PROBE_MS = 10_000;

const ASKED_PROBE_MS = 2000;

const LOST_REASON = "The server stopped answering.";

export async function openHostSocket(input: {
  readonly url: string;
  readonly socket?: OpenWireSocket;
  readonly client: ClientInfo;
  readonly apiMinRevision?: number;
}): Promise<HostSocket> {
  const [control, operations] = await Promise.all([
    openControl({ url: input.url, socket: input.socket }),
    operationsDigest(),
  ]);
  const eventListeners = new Set<(event: SocketEvent) => void>();
  const textListeners = new Set<(frame: TextFrame) => void>();
  const greeted = Promise.withResolvers<WelcomeFrame>();
  const ended = Promise.withResolvers<SocketClosed>();
  let refused: SocketClosed["refused"] = null;
  let lost = false;

  greeted.promise.catch(() => undefined);

  const finish = (closed: { readonly code: number; readonly reason: string }): void => {
    if (lost) return;
    lost = true;
    clearInterval(idle);
    greeted.reject(
      new SdkError(
        "unavailable",
        closed.reason === "" ? `The server closed control (${closed.code}).` : closed.reason,
      ),
    );
    ended.resolve({ ...closed, refused });
  };

  const ask = async (within: number): Promise<void> => {
    const asked = performance.now();
    const silent = Promise.withResolvers<never>();

    const check = (): void => {
      const quiet = performance.now() - Math.max(asked, control.heard());

      if (quiet >= within) silent.reject(new SdkError("unavailable", LOST_REASON));
      else timer = setTimeout(check, within - quiet);
    };

    let timer = setTimeout(check, within);

    try {
      await Promise.race([control.request("server.version"), silent.promise]);
    } catch (error) {
      if (!(error instanceof SdkError) || error.message === LOST_REASON) {
        finish({ code: 1006, reason: LOST_REASON });
        control.close();
      }

      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  const idle = setInterval(() => {
    if (performance.now() - control.heard() < IDLE_PROBE_MS) return;
    void ask(PROBE_MS).catch(() => undefined);
  }, IDLE_PROBE_MS);

  control.onEvent((event) => {
    const frame = event.runtime;

    if (isJsonObject(frame) && events.Check(frame)) {
      for (const listener of eventListeners) listener(frame);
    } else if (texts.Check(frame)) for (const listener of textListeners) listener(frame);
  });

  void control.closed.then(finish);

  const hello = {
    c: "e",
    type: "hello",
    api_min_revision: input.apiMinRevision ?? API_MIN_REVISION,
    api_revision: API_REVISION,
    operations,
    client: input.client,
  } satisfies Json;

  control.request("runtime.hello", hello).then(
    (answer) => {
      if (welcomes.Check(answer)) {
        greeted.resolve(answer);

        return;
      }

      if (refusals.Check(answer)) refused = { reason: answer.reason, message: answer.message };
      finish({ code: 1008, reason: refused?.message ?? "The kernel didn't welcome this client." });
      control.close();
    },
    (error: unknown) => {
      finish({
        code: 1011,
        reason:
          error instanceof SdkError ? error.message : "The kernel failed to greet this client.",
      });
      control.close();
    },
  );

  return {
    welcome: greeted.promise,
    closed: ended.promise,
    control,
    call: (op, value) => control.request(op, value),
    onEvent(listener) {
      eventListeners.add(listener);

      return () => {
        eventListeners.delete(listener);
      };
    },
    onText(listener) {
      textListeners.add(listener);

      return () => {
        textListeners.delete(listener);
      };
    },
    probe: () => ask(ASKED_PROBE_MS),
    close() {
      finish({ code: 1000, reason: "done" });
      control.close();
    },
  };
}
