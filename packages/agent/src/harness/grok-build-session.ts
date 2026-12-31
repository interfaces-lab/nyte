import type { AgentPrompt } from "../agents/prompt.ts";
import { TOOLS_SERVER_NAME } from "../agents/tools.ts";
import { nonEmpty, record } from "../read.ts";
import type { Json } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { blockedServers, runResultFailure, workerFailure } from "./grok-build-failures.ts";
import { modelSelection } from "./grok-build-models.ts";
import { grokView } from "./grok-build-updates.ts";
import type { GrokView } from "./grok-build-updates.ts";
import type { GrokMessage, GrokWorker } from "./grok-build-workers.ts";
import type { HarnessSession, SessionOptions, TurnSink } from "./harness.ts";

/** What `openGrokSession` needs from its harness: a leased worker, a key, the model catalog and Nyte's session options. */
export interface GrokSessionOptions {
  readonly worker: GrokWorker;
  readonly apiKey: string;
  /** The catalog entry of a model, whose parameters a run sets. */
  readonly catalog: (model: string) => Json | undefined;
  readonly session: SessionOptions;
}

interface Turn {
  readonly view: GrokView;
  interrupted: boolean;
}

const TRUSTED_SOURCES = ["project", "user", "team", "mdm", "plugins"] as const;
const UNTRUSTED_SOURCES = ["user", "team", "mdm"] as const;
const OPEN_TIMEOUT_MS = 120_000;
const CLOSE_TIMEOUT_MS = 5000;
const UNFINISHED = "The turn ended before this subagent finished.";

/**
 * Opens a Grok Build agent in the worker, in full access: no sandbox, no review of its tools. An
 * untrusted folder's own Cursor settings, rules, hooks and plugins are left out.
 */
export async function openGrokSession(options: GrokSessionOptions): Promise<HarnessSession> {
  const { worker, apiKey, catalog, session } = options;
  const { cwd, resume, trust, tools, events, log } = session;
  let mcpServers =
    tools === undefined
      ? undefined
      : {
          [TOOLS_SERVER_NAME]: {
            type: "http" as const,
            url: tools.url,
            headers: { Authorization: `Bearer ${tools.token}` },
          },
        };
  let model = session.model;
  let active: Turn | undefined;
  let closed = false;
  const { session: handle, agentId } = await worker
    .call(
      "open",
      {
        cwd,
        apiKey,
        name: `Nyte ${session.env["NYTE_CHAT"] ?? ""}`.trim(),
        model: modelSelection(catalog(model.id), model),
        settingSources: trust?.untrusted === true ? UNTRUSTED_SOURCES : TRUSTED_SOURCES,
        ...(resume?.kind === "continue" ? { resume: resume.session } : {}),
      },
      { signal: session.signal, timeoutMs: OPEN_TIMEOUT_MS },
    )
    .catch((error: unknown) => {
      throw workerFailure(error);
    });
  const unlisten = worker.listen("session", handle, (params) => {
    const update = record(params["update"]);

    if (update !== undefined) active?.view.hear(update);
  });

  const send = async (message: GrokMessage): Promise<unknown> => {
    const params = { session: handle, message, model: modelSelection(catalog(model.id), model) };

    try {
      return await worker.call(
        "send",
        mcpServers === undefined ? params : { ...params, mcpServers },
      );
    } catch (error) {
      const refused = blockedServers(error);

      if (mcpServers === undefined || refused.length === 0) throw error;
      mcpServers = undefined;
      log(
        `Grok Build's team MCP policy blocks ${refused.join(", ")}, so it goes on without Nyte's tools. A team admin can allow the ${TOOLS_SERVER_NAME} server.`,
      );

      return worker.call("send", params);
    }
  };

  const runTurn = async (sink: TurnSink, call: () => Promise<unknown>): Promise<boolean> => {
    if (active !== undefined) throw new Error("Grok Build already has a prompt in progress.");
    const turn: Turn = {
      view: grokView({
        writer: sink.writer,
        cwd,
        events,
        progress: (item, kind, text) => sink.progress(item, kind, text),
      }),
      interrupted: false,
    };

    active = turn;
    try {
      const finished = settle(turn, record(await call()) ?? {});

      if (finished) turn.view.settleBackground();

      return finished;
    } catch (error) {
      if (turn.interrupted) return false;
      throw workerFailure(error);
    } finally {
      turn.view.end(UNFINISHED);
      if (active === turn) active = undefined;
    }
  };

  return {
    id: agentId,

    get hasExited() {
      return closed || worker.hasExited;
    },

    async configure(requested) {
      model = requested;
    },

    async prompt(input, sink) {
      await runTurn(sink, () => send(toMessage(input)));
    },

    async steer(input) {
      const turn = active;

      if (turn === undefined || turn.interrupted || input.images.length > 0) return false;
      const outcome = await worker.call("steer", { session: handle, text: withContext(input) });

      return outcome === "complete_delivered" || outcome === "queued";
    },

    async compact(_focus, instructions, sink) {
      const finished = await runTurn(sink, () => send(instructions));
      const summary = sink.writer.takeText().trim();

      if (!finished || summary === "") return "";
      await runTurn(sink, () => worker.call("summarize", { session: handle }));

      return summary;
    },

    async interrupt() {
      const turn = active;

      if (turn === undefined) return;
      turn.interrupted = true;
      await worker.call("cancel", { session: handle });
    },

    async close() {
      if (closed) return;
      closed = true;
      unlisten();
      await worker
        .call("close", { session: handle }, { timeoutMs: CLOSE_TIMEOUT_MS })
        .catch(() => undefined);
      await worker.release();
    },
  };
}

function settle(turn: Turn, result: Json): boolean {
  const { view } = turn;

  if (turn.interrupted) return false;
  if (result["status"] === "error") throw runResultFailure(result);
  if (result["status"] !== "finished") return false;
  const reply = nonEmpty(result["result"]);

  if (!view.said && reply !== undefined) view.hear({ type: "text-delta", text: reply });
  const failure = view.transportFailure();

  if (failure !== undefined) {
    throw new RunFailure(
      "network",
      `Grok Build lost its connection: ${failure.replace(/^Error: /u, "")}`,
    );
  }

  return true;
}

function toMessage(input: AgentPrompt): GrokMessage {
  const text = withContext(input);

  return input.images.length === 0
    ? text
    : { text, images: input.images.map((image) => ({ data: image.base64, mimeType: image.mime })) };
}

function withContext({ context, text }: AgentPrompt): string {
  return context === undefined ? text : `${context}\n\n${text}`;
}
