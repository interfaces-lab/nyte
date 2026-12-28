import type { Connection } from "@nyte-ai/sdk/connect";
import type { Params } from "@nyte-ai/sdk/server";
import { DATA_PATH, TERMINAL_SUBPROTOCOL, TerminalLane } from "@nyte-ai/sdk/server/terminal";
import type { LanePosition, LaneSocket, TerminalFrame } from "@nyte-ai/sdk/server/terminal";

export type InputParts = Params<"terminals.input">["parts"];

export interface TerminalSize {
  readonly columns: number;
  readonly rows: number;
  readonly yours: boolean;
  readonly owner: string;
}

export type TerminalStatus =
  | { readonly phase: "connecting" }
  | { readonly phase: "live"; readonly size: TerminalSize }
  | { readonly phase: "reconnecting" }
  | { readonly phase: "exited"; readonly exitedAt: number | null };

export interface TerminalSurface {
  restore(snapshot: Uint8Array, size: number): Promise<void>;
  backfill(bytes: Uint8Array): Promise<void>;
  write(bytes: Uint8Array): Promise<void>;
  resize(columns: number, rows: number): Promise<void>;
  text(): Promise<string>;
  showText(): Promise<void>;
  focus(): Promise<void>;
  blur(): Promise<void>;
}

export interface ConnectionOptions {
  readonly terminal: string;
  readonly server: Pick<Connection, "call" | "supports">;
  readonly open: (path: string, protocol: string) => LaneSocket;
  readonly client: string;
  readonly name: string;
}

const RETRY_FIRST_MS = 250;
const RETRY_MOST_MS = 5000;

export class TerminalConnection {
  private readonly options: ConnectionOptions;
  private readonly listeners = new Set<() => void>();
  private status: TerminalStatus = { phase: "connecting" };
  private programTitle = "";
  private surface: TerminalSurface | undefined;
  private lane: TerminalLane | undefined;
  private position: LanePosition | undefined;
  private size: TerminalSize | undefined;
  private fit: { readonly columns: number; readonly rows: number } | undefined;
  private claimed = false;
  private opening = false;
  private live = false;
  private exited = false;
  private wait = RETRY_FIRST_MS;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private typing: InputParts = [];
  private sending = false;

  constructor(options: ConnectionOptions) {
    this.options = options;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  readonly snapshot = (): TerminalStatus => this.status;

  readonly title = (): string => this.programTitle;

  readonly mount = (surface: TerminalSurface | null): (() => void) | undefined =>
    surface === null ? undefined : this.attach(surface);

  private attach(surface: TerminalSurface): () => void {
    this.surface = surface;
    this.position = undefined;
    void this.connect();

    return () => {
      this.surface = undefined;
      clearTimeout(this.retry);
      this.lane?.close();
      this.lane = undefined;
    };
  }

  async text(): Promise<string> {
    return (await this.surface?.text()) ?? "";
  }

  showText(): void {
    void this.surface?.showText();
  }

  focus(): void {
    void this.surface?.focus();
  }

  blur(): void {
    void this.surface?.blur();
  }

  titled(title: string): void {
    this.programTitle = title;
    for (const listener of this.listeners) listener();
  }

  fitted(columns: number, rows: number): void {
    this.fit = { columns, rows };
    if (this.claimed && this.live) this.lane?.want(columns, rows, "request");
  }

  take(): void {
    if (this.fit === undefined) return;
    this.claimed = true;
    if (this.live) this.lane?.want(this.fit.columns, this.fit.rows, "take");
  }

  open(): void {
    this.claimed = true;
    if (this.live) {
      this.take();
      this.focus();
    } else {
      this.opening = true;
    }
  }

  giveBack(): void {
    this.claimed = false;
    const size = this.fit ?? this.size;
    if (size !== undefined && this.live) this.lane?.want(size.columns, size.rows, "give");
  }

  type(parts: InputParts): void {
    this.typing = [...this.typing, ...parts];
    if (!this.sending) void this.flush();
  }

  private async flush(): Promise<void> {
    this.sending = true;
    while (this.typing.length > 0 && this.surface !== undefined) {
      const parts = this.typing;
      this.typing = [];
      await this.options.server
        .call("terminals.input", { id: this.options.terminal, parts })
        .catch(() => undefined);
    }
    this.sending = false;
  }

  refresh(): void {
    if (this.surface === undefined || this.exited) return;
    this.position = undefined;
    void this.connect();
  }

  async connect(): Promise<void> {
    if (this.surface === undefined) return;
    this.exited = false;
    const leaving = this.lane;
    this.lane = undefined;
    this.live = false;
    this.publish({ phase: this.size === undefined ? "connecting" : "reconnecting" });

    let ticket: string;
    try {
      ticket = (
        await this.options.server.call(
          "terminals.connect",
          this.options.server.supports("terminals.connect", "stream_history")
            ? { stream_history: true }
            : {},
        )
      ).ticket;
    } catch {
      leaving?.close();
      return this.again();
    }
    if (this.surface === undefined) {
      leaving?.close();
      return;
    }

    const lane: TerminalLane = new TerminalLane(
      this.options.open(DATA_PATH, TERMINAL_SUBPROTOCOL),
      {
        ticket,
        terminal: this.options.terminal,
        client: this.options.client,
        name: this.options.name,
        ...(this.position === undefined ? {} : { resume: this.position }),
      },
      (frame) => this.apply(lane, frame),
      (end) => {
        if (this.lane !== lane) return;
        this.position = lane.position;
        this.lane = undefined;
        if (end !== "exited") this.again();
      },
    );
    if (leaving !== undefined) lane.takeOver(leaving);
    this.lane = lane;
  }

  private apply(lane: TerminalLane, frame: TerminalFrame): void {
    if (this.lane !== lane) return;
    const surface = this.surface;
    this.wait = RETRY_FIRST_MS;

    switch (frame.type) {
      case "snapshot":
        void surface?.restore(frame.snapshot.slice(), frame.size);
        break;
      case "history":
        void surface?.backfill(frame.bytes.slice());
        break;
      case "data":
        void surface?.write(frame.bytes.slice());
        break;
      case "size":
        void surface?.resize(frame.columns, frame.rows);
        this.size = {
          columns: frame.columns,
          rows: frame.rows,
          yours: frame.yours,
          owner: frame.name,
        };
        if (!this.live && frame.yours) this.claimed = true;
        if (this.opening) this.focus();
        this.opening = false;
        if (!this.live && this.claimed && this.fit !== undefined) {
          lane.want(this.fit.columns, this.fit.rows, "request");
        }
        this.live = true;
        this.publish({ phase: "live", size: this.size });
        break;
      case "exit":
        this.exited = true;
        this.publish({ phase: "exited", exitedAt: frame.exitedAt });
        break;
      default:
        break;
    }
  }

  private publish(status: TerminalStatus): void {
    this.status = status;
    for (const listener of this.listeners) listener();
  }

  private again(): void {
    if (this.surface === undefined || this.exited) return;
    this.live = false;
    this.publish({ phase: "reconnecting" });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.connect(), this.wait);
    this.wait = Math.min(this.wait * 2, RETRY_MOST_MS);
  }
}
