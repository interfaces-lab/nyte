import type { Params, Server } from "@nyte-ai/sdk/server";
import { DATA_PATH, TERMINAL_SUBPROTOCOL, TerminalLane } from "@nyte-ai/sdk/server/terminal";
import type { LanePosition, LaneSocket, TerminalFrame } from "@nyte-ai/sdk/server/terminal";

export type InputParts = Params<"terminals.input">["parts"];

/** The terminal's size and whose it is, as the last SIZE said. */
export interface TerminalSize {
  readonly columns: number;
  readonly rows: number;
  /** This phone owns the size. */
  readonly yours: boolean;
  /** The device the terminal is sized for, or the host's machine when no device owns it. */
  readonly owner: string;
}

export type TerminalStatus =
  | { readonly phase: "connecting" }
  | { readonly phase: "live"; readonly size: TerminalSize }
  | {
      readonly phase: "reconnecting";
      readonly size: TerminalSize | undefined;
      readonly reason: string;
    }
  | {
      readonly phase: "exited";
      readonly size: TerminalSize | undefined;
      readonly code: number | null;
      readonly exitedAt: number | null;
    };

/** The native view, fed in stream order. */
export interface TerminalSurface {
  restore(snapshot: Uint8Array): Promise<void>;
  write(bytes: Uint8Array): Promise<void>;
  resize(columns: number, rows: number): Promise<void>;
  text(): Promise<string>;
  focus(): Promise<void>;
  blur(): Promise<void>;
}

export interface ConnectionOptions {
  readonly terminal: string;
  readonly server: Pick<Server, "call">;
  /** Opens a WebSocket on the host at path with protocol, the way the app reaches its host. */
  readonly open: (path: string, protocol: string) => LaneSocket;
  /** Names this view; the same across launches, so it gets its size back when it returns. */
  readonly client: string;
  /** This device's name for people. */
  readonly name: string;
  /**
   * Ask for the size once the view has measured, as for a shell this phone started: it becomes
   * the owner unless another device has claimed the size.
   */
  readonly claim?: boolean;
}

const RETRY_FIRST_MS = 250;
const RETRY_MOST_MS = 5000;

/**
 * One terminal on the host, followed over `/api/data` while a `<Terminal>` shows it, with what
 * it types sent over the control socket. It resumes after a drop from the last byte it applied
 * and reclaims the size it held. It stops reconnecting once the terminal exits, until `rerun`.
 * Read its status with `useSyncExternalStore(connection.subscribe, connection.snapshot)`.
 */
export class TerminalConnection {
  private readonly options: ConnectionOptions;
  private readonly listeners = new Set<() => void>();
  private status: TerminalStatus = { phase: "connecting" };
  private surface: TerminalSurface | undefined;
  private lane: TerminalLane | undefined;
  private position: LanePosition | undefined;
  private size: TerminalSize | undefined;
  private fit: { readonly columns: number; readonly rows: number } | undefined;
  private claimed = false;
  private live = false;
  private exited = false;
  private stopped = false;
  private wait = RETRY_FIRST_MS;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private typing: InputParts = [];
  private sending = false;

  constructor(options: ConnectionOptions) {
    this.options = options;
    this.claimed = options.claim === true;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  readonly snapshot = (): TerminalStatus => this.status;

  /** The native view's ref: it follows the terminal while the view is mounted, from a fresh screen. */
  readonly mount = (surface: TerminalSurface | null): (() => void) | undefined =>
    surface === null ? undefined : this.attach(surface);

  private attach(surface: TerminalSurface): () => void {
    this.surface = surface;
    this.position = undefined;
    this.stopped = false;
    void this.connect();

    return () => {
      this.stopped = true;
      this.surface = undefined;
      clearTimeout(this.retry);
      this.lane?.close();
      this.lane = undefined;
    };
  }

  async text(): Promise<string> {
    return (await this.surface?.text()) ?? "";
  }

  focus(): void {
    void this.surface?.focus();
  }

  blur(): void {
    void this.surface?.blur();
  }

  /** The grid this phone's view fits, which it asks for while it owns the size. */
  fitted(columns: number, rows: number): void {
    this.fit = { columns, rows };
    if (this.claimed && this.live) this.lane?.want(columns, rows, "request");
  }

  /** Makes this phone own the size, so the terminal reflows to its grid. */
  take(): void {
    if (this.fit === undefined) return;
    this.claimed = true;
    if (this.live) this.lane?.want(this.fit.columns, this.fit.rows, "take");
  }

  /** Hands the size back to the device that owned it before. */
  giveBack(): void {
    this.claimed = false;
    const size = this.fit ?? this.size;
    if (size !== undefined && this.live) this.lane?.want(size.columns, size.rows, "give");
  }

  /** Starts an exited terminal's command again and follows the new run. */
  async rerun(): Promise<void> {
    await this.options.server.call("terminals.rerun", { id: this.options.terminal });
    this.exited = false;
    this.wait = RETRY_FIRST_MS;
    await this.connect();
  }

  /** Sends typing in order: parts typed while a call is out go together in the next one. */
  type(parts: InputParts): void {
    this.typing = [...this.typing, ...parts];
    if (!this.sending) void this.flush();
  }

  private async flush(): Promise<void> {
    this.sending = true;
    while (this.typing.length > 0 && !this.stopped) {
      const parts = this.typing;
      this.typing = [];
      await this.options.server
        .call("terminals.input", { id: this.options.terminal, parts })
        .catch(() => undefined);
    }
    this.sending = false;
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.lane?.close();
    this.lane = undefined;
    this.live = false;
    this.publish(
      this.size === undefined
        ? { phase: "connecting" }
        : { phase: "reconnecting", size: this.size, reason: "Connecting to the terminal." },
    );

    let ticket: string;
    try {
      ticket = (await this.options.server.call("terminals.connect", {})).ticket;
    } catch (error) {
      this.again(error instanceof Error ? error.message : String(error));

      return;
    }
    if (this.stopped) return;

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
        if (end === "exited" || this.exited || this.stopped) return;
        this.again(end === "closed" ? "The connection to the terminal closed." : end.message);
      },
    );
    this.lane = lane;
  }

  private apply(lane: TerminalLane, frame: TerminalFrame): void {
    if (this.lane !== lane) return;
    const surface = this.surface;
    this.wait = RETRY_FIRST_MS;

    switch (frame.type) {
      case "snapshot":
        void surface?.restore(frame.snapshot.slice());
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
        if (!this.live && this.claimed && this.fit !== undefined) {
          lane.want(this.fit.columns, this.fit.rows, "request");
        }
        this.live = true;
        this.publish({ phase: "live", size: this.size });
        break;
      case "exit":
        this.exited = true;
        this.publish({
          phase: "exited",
          size: this.size,
          code: frame.code,
          exitedAt: frame.exitedAt,
        });
        break;
      default:
        break;
    }
  }

  private publish(status: TerminalStatus): void {
    this.status = status;
    for (const listener of this.listeners) listener();
  }

  private again(reason: string): void {
    if (this.stopped || this.exited) return;
    this.live = false;
    this.publish({ phase: "reconnecting", size: this.size, reason });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.connect(), this.wait);
    this.wait = Math.min(this.wait * 2, RETRY_MOST_MS);
  }
}
