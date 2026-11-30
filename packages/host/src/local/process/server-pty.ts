import { dev } from "@nyte-ai/core";
import type {
  ProcessNotice,
  ProcessSignal,
  ServerChannel,
  StartedProcess,
} from "../../runtime/channel.ts";
import type { Pty, PtyModule } from "./jobs.ts";

const SIGNALS: ReadonlyMap<string, ProcessSignal> = new Map(
  (["SIGHUP", "SIGINT", "SIGTERM", "SIGKILL"] as const).map((name) => [name, name]),
);

export function serverPty(server: ServerChannel): PtyModule {
  return {
    async spawn(file, args, options) {
      const started = await server.request("process.start", {
        command: [file, ...args],
        cwd: options.cwd,
        env: definedEntries(options.env),
        rows: options.rows,
        cols: options.cols,
      });

      return serverProcess(server, started);
    },
  };
}

type ExitListener = (exit: { readonly exitCode: number; readonly signal?: number }) => void;

function serverProcess(server: ServerChannel, started: StartedProcess): Pty {
  const decoder = new TextDecoder();
  const held: ProcessNotice[] = [];
  let data: ((text: string) => void) | null = null;
  let exit: ExitListener | null = null;

  const send = (request: Promise<unknown>, what: string): void => {
    request.catch((error: unknown) => dev("jobs", what, { id: started.id, error: String(error) }));
  };

  const handle = (notice: ProcessNotice): void => {
    if (data === null || exit === null) {
      held.push(notice);

      return;
    }

    switch (notice.kind) {
      case "output":
        data(decoder.decode(notice.bytes, { stream: true }));
        break;
      case "gap":
        break;
      case "exited":
        data(decoder.decode());
        stopFollowing();
        send(server.request("process.close", { id: started.id }), "close-failed");
        exit(notice.code < 0 ? { exitCode: notice.code, signal: 1 } : { exitCode: notice.code });
        break;
      default: {
        const _exhaustive: never = notice;
        throw new Error(`Unhandled process notice ${JSON.stringify(_exhaustive)}`);
      }
    }
  };

  const attached = (): void => {
    if (data === null || exit === null) return;
    for (const notice of held.splice(0)) handle(notice);
  };

  const stopFollowing = server.follow(started.id, handle);

  return {
    pid: started.pid,
    onData: (listener) => {
      data = listener;
      attached();
    },
    onExit: (listener) => {
      exit = listener;
      attached();
    },
    write: async (bytes) => {
      await server.request("process.input", { id: started.id, data: bytes.toBase64() });
    },
    resize: (columns, rows) =>
      send(
        server.request("process.resize", { id: started.id, rows, cols: columns }),
        "resize-failed",
      ),
    kill: (signal = "SIGHUP") => {
      const known = SIGNALS.get(signal);

      if (known === undefined) return;
      send(server.request("process.signal", { id: started.id, signal: known }), "signal-failed");
    },
    pause: () => undefined,
    resume: () => undefined,
  };
}

function definedEntries(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
