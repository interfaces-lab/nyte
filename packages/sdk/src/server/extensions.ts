import type { ApiJSON } from "./api.gen.ts";
import type { Answering, Params, Server, ServiceHandlers, Services } from "./client.ts";

type Callbacks = Services["extension"];

export type ToolCall = Callbacks["extension.tool"]["params"];
export type ToolAnswer = Callbacks["extension.tool"]["result"];
export type CommandCall = Callbacks["extension.command"]["params"];
export type CommandAnswer = Callbacks["extension.command"]["result"];
export type ExtensionManifest = Params<"extensions.register">;

export interface Extension {
  readonly manifest: ExtensionManifest;
  tool?(call: ToolCall, answering: Answering<{ output: string }>): Promise<ToolAnswer>;
  command?(call: CommandCall, answering: Answering<never>): Promise<CommandAnswer>;
  settings?(values: Readonly<Record<string, ApiJSON>>): void;
}

export interface ExtensionHost {
  readonly service: ServiceHandlers<"extension">;
  register(server: Server, signal: AbortSignal): Promise<void>;
  add(extension: Extension): () => void;
}

export function extensionHost(initial: readonly Extension[] = []): ExtensionHost {
  const extensions = new Map(initial.map((ext) => [ext.manifest.name, ext]));
  const listeners = new Set<(name: string, ext?: Extension) => void>();

  const named = (name: string): Extension => {
    const ext = extensions.get(name);
    if (!ext) throw new Error(`This connection hosts no extension ${name}.`);
    return ext;
  };

  const notify = (name: string, ext?: Extension): void => {
    for (const listener of listeners) listener(name, ext);
  };

  return {
    service: {
      async "extension.tool"(call, answering) {
        const ext = named(call.extension);
        if (!ext.tool) throw new Error(`${call.extension} runs no tools.`);
        return ext.tool(call, answering);
      },
      async "extension.command"(call, answering) {
        const ext = named(call.extension);
        if (!ext.command) throw new Error(`${call.extension} runs no commands.`);
        return ext.command(call, answering);
      },
    },

    async register(server, signal) {
      if (signal.aborted) return;

      const held = new Map<string, AbortController>();
      const holding = new Set<Promise<void>>();
      const failed = Promise.withResolvers<never>();
      const ended = Promise.withResolvers<void>();
      let stopped = false;

      failed.promise.catch(() => undefined);

      const stop = (): void => {
        if (stopped) return;
        stopped = true;
        ended.resolve();
        for (const own of held.values()) own.abort();
        held.clear();
      };

      signal.addEventListener("abort", stop, { once: true });

      const sync = (name: string, ext?: Extension): void => {
        held.get(name)?.abort();
        if (!ext || stopped) {
          held.delete(name);
          return;
        }
        const own = new AbortController();
        const task = (async () => {
          for await (const { settings } of server.watch("extensions.register", ext.manifest, {
            signal: own.signal,
          })) {
            ext.settings?.(settings);
          }
        })().catch((error: unknown) => {
          if (own.signal.aborted || stopped) return;
          if (!(error instanceof Error && error.name === "ServerError" && "code" in error)) {
            failed.reject(error);
          } else if (error.code === "unavailable") {
            stop();
          } else if (error.code === "bad_request" || error.code === "conflict") {
            held.delete(name);
            console.error(`The server refused the extension ${name}: ${error.message}`);
          } else {
            failed.reject(error);
          }
        });
        held.set(name, own);
        holding.add(task);
        void task.finally(() => holding.delete(task));
      };

      listeners.add(sync);
      try {
        for (const [name, ext] of extensions) sync(name, ext);
        await Promise.race([ended.promise, server.closed, failed.promise]);
      } finally {
        stop();
        signal.removeEventListener("abort", stop);
        listeners.delete(sync);
        await Promise.allSettled(holding);
      }
    },

    add(ext) {
      const { name } = ext.manifest;
      extensions.set(name, ext);
      notify(name, ext);
      return () => {
        if (extensions.get(name) !== ext) return;
        extensions.delete(name);
        notify(name);
      };
    },
  };
}
