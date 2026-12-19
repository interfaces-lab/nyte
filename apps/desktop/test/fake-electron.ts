/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion, unicorn/prefer-event-target -- Electron's objects are EventEmitters, and this stands in for them, typed as loosely as Electron leaves a test to */
import { EventEmitter } from "node:events";

const quiet = (): undefined => undefined;

function lenient<T extends object>(target: T): T {
  return new Proxy(target, {
    get: (object, property) =>
      property in object || typeof property === "symbol" ? object[property as keyof T] : quiet,
  });
}

const contentsById = new Map<number, FakeWebContents>();
let nextContents = 1;

/**
 * Stands in for Electron's `WebContents`. It records what main sends and emits `destroyed` when
 * closed. A method it doesn't define returns undefined instead of throwing.
 */
export class FakeWebContents extends EventEmitter {
  readonly id = nextContents++;
  readonly type: string;
  /** Every message sent to the page with `send`, in order. */
  readonly sent: { readonly channel: string; readonly args: readonly unknown[] }[] = [];
  session = fakeSession("default");
  readonly debugger = lenient(new EventEmitter());
  readonly ipc = lenient(new EventEmitter());
  readonly mainFrame = lenient({ frames: [] });
  hostWebContents: FakeWebContents | null = null;
  url = "about:blank";
  private destroyed = false;

  constructor(type: string) {
    super();
    this.type = type;
    const lenientSelf = lenient(this);

    contentsById.set(this.id, lenientSelf);

    return lenientSelf;
  }

  getType(): string {
    return this.type;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  getURL(): string {
    return this.url;
  }

  getTitle(): string {
    return "";
  }

  isLoading(): boolean {
    return false;
  }

  isFocused(): boolean {
    return false;
  }

  getZoomFactor(): number {
    return 1;
  }

  getOSProcessId(): number {
    return 1000 + this.id;
  }

  send(channel: string, ...args: unknown[]): void {
    this.sent.push({ channel, args });
  }

  loadURL(url: string): Promise<void> {
    this.url = url;

    return Promise.resolve();
  }

  invalidate(): void {
    setTimeout(() => {
      if (!this.destroyed) this.emit("paint");
    }, 0);
  }

  executeJavaScript(): Promise<unknown> {
    return Promise.resolve(undefined);
  }

  close(): void {
    this.destroy();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    contentsById.delete(this.id);
    this.emit("destroyed");
  }
}

const windows = new Set<FakeBrowserWindow>();
let focused: FakeBrowserWindow | null = null;

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Stands in for Electron's `BrowserWindow`. It keeps its bounds, visibility and focus, and emits
 * `close` and `closed` when closed. A method it doesn't define returns undefined instead of
 * throwing.
 */
export class FakeBrowserWindow extends EventEmitter {
  readonly webContents: FakeWebContents;
  /** The options the window was made with. */
  readonly options: Record<string, unknown>;
  private bounds: Bounds;
  private destroyed = false;
  private visible: boolean;

  constructor(options: Record<string, unknown> = {}) {
    super();
    this.options = options;
    this.webContents = new FakeWebContents(options["offscreen"] === true ? "offscreen" : "window");
    this.bounds = {
      x: Number(options["x"] ?? 0),
      y: Number(options["y"] ?? 0),
      width: Number(options["width"] ?? 800),
      height: Number(options["height"] ?? 600),
    };
    this.visible = options["show"] !== false;
    const lenientSelf = lenient(this);

    windows.add(lenientSelf);

    return lenientSelf;
  }

  /** Newest first, as Electron lists them on macOS. */
  static getAllWindows(): FakeBrowserWindow[] {
    return [...windows].toReversed();
  }

  static getFocusedWindow(): FakeBrowserWindow | null {
    return focused;
  }

  static fromWebContents(contents: { readonly id: number }): FakeBrowserWindow | null {
    return [...windows].find((window) => window.webContents.id === contents.id) ?? null;
  }

  static fromId(id: number): FakeBrowserWindow | null {
    return [...windows].find((window) => window.webContents.id === id) ?? null;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  isVisible(): boolean {
    return this.visible;
  }

  isMinimized(): boolean {
    return false;
  }

  isFullScreen(): boolean {
    return false;
  }

  show(): void {
    this.visible = true;
    this.emit("show");
  }

  hide(): void {
    this.visible = false;
  }

  focus(): void {
    focused = FakeBrowserWindow.fromId(this.webContents.id);
    this.emit("focus");
  }

  getBounds(): Bounds {
    return { ...this.bounds };
  }

  getContentBounds(): Bounds {
    return { ...this.bounds };
  }

  setBounds(bounds: Partial<Bounds>): void {
    this.bounds = { ...this.bounds, ...bounds };
  }

  setContentSize(width: number, height: number): void {
    this.bounds = { ...this.bounds, width, height };
  }

  loadURL(url: string): Promise<void> {
    return this.webContents.loadURL(url);
  }

  close(): void {
    if (this.destroyed) return;
    this.emit("close", { preventDefault: quiet });
    this.destroy();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    windows.delete(this);
    if (focused === this) focused = null;
    this.emit("closed");
    this.webContents.destroy();
  }
}

export const BrowserWindow = FakeBrowserWindow;

export const webContents = {
  getAllWebContents: (): FakeWebContents[] => [...contentsById.values()],
  fromId: (id: number): FakeWebContents | undefined => contentsById.get(id),
  getFocusedWebContents: (): FakeWebContents | null => focused?.webContents ?? null,
};

/** A guest page's contents, as a `<webview>` on `partition` makes them in the window `host`. */
export function fakeGuest(host: { readonly id: number }, partition: string): FakeWebContents {
  const guest = new FakeWebContents("webview");

  guest.hostWebContents = contentsById.get(host.id) ?? null;
  guest.session = session.fromPartition(partition);

  return guest;
}

function mainFrame(sender: { readonly id: number }): object {
  return "mainFrame" in sender && typeof sender.mainFrame === "object" && sender.mainFrame !== null
    ? sender.mainFrame
    : {};
}

class FakeIpcMain extends EventEmitter {
  readonly handlers = new Map<string, (...args: never[]) => unknown>();

  handle(channel: string, handler: (...args: never[]) => unknown): void {
    if (this.handlers.has(channel)) {
      throw new Error(`Attempted to register a second handler for '${channel}'`);
    }
    this.handlers.set(channel, handler);
  }

  removeHandler(channel: string): void {
    this.handlers.delete(channel);
  }

  invoke(channel: string, sender: { readonly id: number }, ...args: unknown[]): unknown {
    return this.invokeFrom(channel, sender, mainFrame(sender), ...args);
  }

  invokeFrom(
    channel: string,
    sender: { readonly id: number },
    frame: object,
    ...args: unknown[]
  ): unknown {
    const handler = this.handlers.get(channel) as
      | ((event: unknown, ...rest: unknown[]) => unknown)
      | undefined;

    if (handler === undefined) throw new Error(`No handler for ${channel}`);

    return handler({ sender, senderFrame: frame }, ...args);
  }

  sendFrom(
    channel: string,
    sender: { readonly id: number },
    frame: object = mainFrame(sender),
    ...args: unknown[]
  ): void {
    this.emit(channel, { sender, senderFrame: frame }, ...args);
  }
}

/**
 * Stands in for Electron's `ipcMain`. A test reads the registered `handlers`, calls one with
 * `invoke` or `invokeFrom`, and sends to listeners with `sendFrom`. The `From` forms take the
 * frame the message comes from, so a test can send from a subframe.
 */
export const ipcMain = new FakeIpcMain();

class FakeApp extends EventEmitter {
  isPackaged = false;
  userAgentFallback = "Mozilla/5.0 Electron";
  readonly dock = lenient({});

  getPath(name: string): string {
    return `/nonexistent/nyte-fake-electron/${name}`;
  }

  getAppPath(): string {
    return "/nonexistent/nyte-fake-electron/app";
  }

  getName(): string {
    return "Nyte";
  }

  getVersion(): string {
    return "0.0.0";
  }

  whenReady(): Promise<void> {
    return Promise.resolve();
  }
}

export const app = lenient(new FakeApp());

class FakeScreen extends EventEmitter {
  private readonly display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 2560, height: 1600 },
    workArea: { x: 0, y: 25, width: 2560, height: 1575 },
    scaleFactor: 2,
  };

  getPrimaryDisplay() {
    return this.display;
  }

  getAllDisplays() {
    return [this.display];
  }

  getDisplayMatching() {
    return this.display;
  }

  getDisplayNearestPoint() {
    return this.display;
  }

  getCursorScreenPoint() {
    return { x: 100, y: 100 };
  }
}

export const screen = lenient(new FakeScreen());

class FakeNativeTheme extends EventEmitter {
  themeSource: "system" | "light" | "dark" = "system";
  shouldUseDarkColors = false;
  shouldUseHighContrastColors = false;
}

export const nativeTheme = new FakeNativeTheme();

function fakeSession(partition: string) {
  const session = new EventEmitter();

  return lenient(
    Object.assign(session, {
      partition,
      webRequest: lenient({}),
      protocol: lenient({}),
      getUserAgent: () => app.userAgentFallback,
    }),
  );
}

const sessions = new Map<string, ReturnType<typeof fakeSession>>();

export const session = {
  get defaultSession() {
    return session.fromPartition("default");
  },
  fromPartition(partition: string) {
    const known = sessions.get(partition) ?? fakeSession(partition);

    sessions.set(partition, known);

    return known;
  },
};

/** Stands in for Electron's `Notification`. Showing one emits `show` and calls `heard`. */
export class Notification extends EventEmitter {
  /** Called with each notification as it is shown, for a test to see what main showed. */
  static heard: ((notification: Notification) => void) | undefined;

  static isSupported(): boolean {
    return true;
  }

  readonly options: Record<string, unknown>;

  constructor(options: Record<string, unknown> = {}) {
    super();
    this.options = options;
  }

  show(): void {
    Notification.heard?.(this);
    this.emit("show");
  }

  close(): void {
    this.emit("close");
  }
}

export const Menu = lenient({
  getApplicationMenu: () => null,
  buildFromTemplate: () => lenient({ items: [] }),
});

export const dialog = lenient({});

export const shell = lenient({});

export const clipboard = lenient({});

export const nativeImage = lenient({ createEmpty: () => lenient({ isEmpty: () => true }) });

export const systemPreferences = lenient({ getAccentColor: () => "0a84ffff" });

export const powerMonitor = lenient(new EventEmitter());

/**
 * Forgets the windows, web contents, sessions and handlers a test made, and removes every
 * listener on the shared objects. Call it between tests.
 *
 * This module is the Electron that `vitest.config.ts` puts in place of the real package for
 * `src/main/**\/*.leaks.test.ts` and `src/main/**\/*.electron.test.ts`. Windows, web contents,
 * `ipcMain`, `app`, `screen`, `nativeTheme`, sessions and notifications are real event emitters,
 * so a test can count the listeners a module leaves on them. Everything else answers with
 * harmless defaults.
 */
export function resetElectron(): void {
  for (const window of windows) window.destroy();
  for (const each of contentsById.values()) each.destroy();
  focused = null;
  ipcMain.handlers.clear();
  ipcMain.removeAllListeners();
  app.removeAllListeners();
  screen.removeAllListeners();
  nativeTheme.removeAllListeners();
  for (const known of sessions.values()) known.removeAllListeners();
  sessions.clear();
  Notification.heard = undefined;
}
