import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, Params, Result } from "@nyte-ai/sdk/server";
import { editedText } from "./remote-edits.ts";

type OpenEvent = Events<"documents.open">;

const PATH = "a.ts";

/** One running server's document, as server/workspace/documents.go keeps it. */
export class FakeDocument {
  text: string;
  base: string;
  conflict = false;
  version = 1;
  path = PATH;
  id: string | undefined;
  refusals = 0;
  file: string;
  readonly started: string | undefined;
  /** The server's unsaved_id. */
  unsavedId: string | undefined;
  readonly takesBase: boolean;
  restored: readonly string[] = [];
  /** Names the text that the last stop left, when the document began as that. */
  kept: string | undefined;
  readonly followers = new Set<(event: OpenEvent) => void>();

  constructor(file: string, started: string | undefined, takesBase = true) {
    this.file = file;
    this.started = started;
    this.unsavedId = started;
    this.takesBase = takesBase;
    this.text = file;
    this.base = file;
  }

  get dirty(): boolean {
    return this.text !== this.base;
  }

  /** Text that another window sent. */
  typedElsewhere(text: string): void {
    this.text = text;
    this.changed();
  }

  /** The document in the server that comes after a stop that kept its text. */
  restarted(started: string): FakeDocument {
    const next = new FakeDocument(this.file, started, this.takesBase);

    next.unsavedId = this.unsavedId;
    next.path = this.path;
    next.text = this.text;
    next.base = this.base;
    next.conflict = this.conflict;
    next.restored = this.restored;
    if (this.dirty) next.kept = this.text;

    return next;
  }

  /** The document that `first`, which began as kept text, is again in the server after a crash. */
  static crashed(first: FakeDocument, kept: string, started: string): FakeDocument {
    const next = new FakeDocument(first.file, started, first.takesBase);

    next.text = kept;
    next.base = first.base;
    next.kept = kept;

    return next;
  }

  saved(): void {
    this.file = this.text;
    this.base = this.text;
    this.changed();
  }

  discarded(): void {
    this.text = this.file;
    this.base = this.file;
    this.conflict = false;
    this.changed();
  }

  written(file: string): void {
    this.file = file;
    if (this.dirty) this.conflict = file !== this.base;
    else {
      this.text = file;
      this.base = file;
    }
    this.changed();
  }

  change(params: Params<"documents.change">): Result<"documents.change"> {
    if (params.path !== this.path) {
      throw new ServerError("not_found", `${PATH} was moved`);
    }
    if (params.version !== this.version || (params.id !== undefined && params.id !== this.id)) {
      this.refusals += 1;
      throw this.refusals < 20
        ? new ServerError("conflict", `${PATH} moved on`)
        : new Error("It is asked without end");
    }
    const clean = !this.dirty;

    this.text = editedText(this.text, params.changes);
    if (clean && this.takesBase && params.base !== undefined && params.base !== this.base) {
      this.base = params.base;
      this.conflict = true;
    }
    if (params.restores !== undefined) this.restored = [...this.restored, params.restores];
    this.changed(params.origin);

    return { version: this.version };
  }

  movesTo(path: string): void {
    this.path = path;
    this.tell({ from: this.version, path });
  }

  whole(asked: string): OpenEvent & { text: string } {
    return {
      ...this.state(),
      text: this.text,
      ...(this.id !== undefined && { id: this.id }),
      ...(this.restored.length > 0 && { restored: [...this.restored] }),
      ...(this.kept !== undefined && { kept: this.kept }),
      ...(asked !== this.path && { path: this.path }),
    };
  }

  private state(): OpenEvent {
    return {
      version: this.version,
      disk: this.file,
      ...(this.dirty && { dirty: true, ...(this.takesBase && { base: this.base }) }),
      ...(this.conflict && { conflict: true }),
    };
  }

  private changed(origin?: string): void {
    this.version += 1;
    this.tell({
      from: this.version - 1,
      edits: [{ text: this.text }],
      ...(origin !== undefined && { origin }),
    });
  }

  private tell(more: Partial<OpenEvent>): void {
    for (const follower of this.followers) follower({ ...this.state(), ...more });
  }
}

/** A connection to whichever document's server is up, which streams and calls find again. */
export function fakeLink(first: FakeDocument, id = "studio") {
  let up: FakeDocument | undefined;
  let elsewhere: FakeDocument | undefined;
  let state: ConnectionState = { kind: "connecting" };
  let back = Promise.withResolvers<FakeDocument>();
  const drops = new Set<() => void>();
  const listeners = new Set<() => void>();
  const lost: (() => void)[] = [];

  const enter = (next: ConnectionState): void => {
    state = next;
    for (const listener of listeners) listener();
  };

  const find = (document: FakeDocument, id: string | undefined): FakeDocument =>
    id !== undefined && id === elsewhere?.id ? elsewhere : document;

  const connect = (document: FakeDocument, moved?: FakeDocument): void => {
    up = document;
    elsewhere = moved;
    enter({
      kind: "open",
      fit: "fits",
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- what tells one running server from another
      server: {
        id,
        ...(document.started !== undefined && { started_at: document.started }),
        ...(document.unsavedId !== undefined && { unsaved_id: document.unsavedId }),
      } as Result<"server.version">,
    });
    back.resolve(document);
  };

  const stub = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    },
    supports: (method: string, param?: string) =>
      !(method === "documents.change" && param === "base") || up?.takesBase !== false,
    call: async (method: string, params: Params<"documents.change">) => {
      const document = find(up ?? (await back.promise), params.id);

      await Promise.resolve();
      if (method === "documents.read") return document.whole(params.path);
      const answer = document.change(params);

      if (lost.length > 0) {
        lost.pop()?.();
        throw new ServerError("unknown", "The connection dropped.");
      }

      return answer;
    },
    async *watch(
      _method: string,
      params: { path: string; id?: string },
      call: { signal: AbortSignal },
    ) {
      while (!call.signal.aborted) {
        const document = find(up ?? (await back.promise), params.id);
        const queued: OpenEvent[] = [document.whole(params.path)];
        let wake = Promise.withResolvers<void>();
        let live = true;
        const follow = (event: OpenEvent): void => {
          queued.push(event);
          wake.resolve();
        };
        const end = (): void => {
          live = false;
          wake.resolve();
        };

        document.followers.add(follow);
        drops.add(end);
        call.signal.addEventListener("abort", end);
        while (live) {
          const event = queued.shift();

          if (event !== undefined) yield event;
          else {
            await wake.promise;
            wake = Promise.withResolvers<void>();
          }
        }
        document.followers.delete(follow);
        drops.delete(end);
      }
    },
  };

  connect(first);

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watches and calls that unsaved text makes
    connection: stub as unknown as Connection,
    drop: (): void => {
      up = undefined;
      back = Promise.withResolvers<FakeDocument>();
      enter({ kind: "away", reason: "gone", since: 0, unstable: false });
      for (const end of drops) end();
    },
    connect,
    loseNextAnswer: (): void => {
      lost.push(() => {
        up = undefined;
        back = Promise.withResolvers<FakeDocument>();
        enter({ kind: "away", reason: "gone", since: 0, unstable: false });
        for (const end of drops) end();
      });
    },
  };
}

/** Lets everything that waits for nothing but its turn go on. */
export async function idle(): Promise<void> {
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve();
}
