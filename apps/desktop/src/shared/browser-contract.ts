export interface BrowserSurfaceState {
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly secure: "https" | "http" | "none";
  /** Whether the ad blocker filters this page; `unavailable` when the build has no filter lists. */
  readonly blocking: "on" | "paused" | "off" | "unavailable";
  readonly blocked: number;
  readonly error: BrowserPageError | undefined;
  readonly agentHolders: number;
  readonly fullscreen: boolean;
  readonly deniedPermissions: readonly string[];
  readonly design: BrowserDesign;
}

interface BrowserPageError {
  readonly code: number;
  readonly description: string;
  /** A local host whose certificate this computer doesn't trust, which the person may trust for this run. */
  readonly untrustedHost?: string;
}

export interface BrowserDownload {
  readonly id: string;
  readonly url: string;
  readonly filename: string;
  readonly path: string;
  readonly received: number;
  readonly total: number;
  readonly state: "progressing" | "completed" | "cancelled" | "interrupted";
}

export interface BrowserFindResult {
  readonly active: number;
  readonly total: number;
}

export interface BrowserHistoryEntry {
  readonly url: string;
  readonly title: string;
  readonly visitedAt: number;
  readonly visits: number;
}

export type BrowserAction =
  | "screenshot"
  | "copy-url"
  | "clear-history"
  | "clear-cookies"
  | "clear-cache";

export type BrowserMenuAction = BrowserAction | "hard-reload" | "toggle-bookmarks";

export type BrowserShieldChange =
  | { readonly kind: "everywhere"; readonly block: boolean }
  | { readonly kind: "host"; readonly block: boolean };

export type BrowserNavigationAction =
  | "back"
  | "forward"
  | "reload"
  | "hard-reload"
  | "stop"
  | "trust-certificate"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | "toggle-devtools";

export interface BrowserKey {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly repeat: boolean;
}

/** The channel a page's preload tells its embedding window on that a person pressed inside the page. */
export const BROWSER_PAGE_PRESS_CHANNEL = "nyte:browser-page-press";

export interface BrowserShownMessage {
  readonly surface: string;
  readonly visible: boolean;
}

/** A page this window's renderer hosts in a `<webview>`. Main decides the list; the renderer mounts it. */
export interface BrowserGuest {
  readonly surface: string;
  /** The session partition the element attaches with. */
  readonly partition: string;
  /** Changes when main needs a fresh guest for the same surface, so the element remounts. */
  readonly generation: number;
  /** Whether the guest keeps painting while no slot shows it, because an agent drives it or a capture is due. */
  readonly painting: boolean;
}

export type BrowserEvent =
  | { kind: "browser_guests"; guests: readonly BrowserGuest[] }
  | { kind: "browser_changed"; surface: string; state: BrowserSurfaceState }
  | { kind: "browser_open_tab"; surface: string; url: string; background: boolean }
  | { kind: "browser_key"; surface: string; key: BrowserKey }
  | { kind: "browser_design_pick"; surface: string; pick: BrowserDesignPick }
  | { kind: "browser_download"; surface: string; download: BrowserDownload }
  | { kind: "browser_login_requested"; surface: string; host: string; realm: string }
  | {
      kind: "browser_history_changed";
      /** The folder whose Browser tabs share this history. */
      owner: string | null;
      entries: readonly BrowserHistoryEntry[];
    }
  | {
      kind: "browser_agent_opened";
      /** The chat whose agent opened the page; its folder's workbench shows it. */
      chat: string;
      surface: string;
      url: string;
    };

export interface BrowserDesignViews {
  readonly xray: boolean;
  readonly rulers: boolean;
  readonly grid: boolean;
  readonly contrast: boolean;
}

export interface BrowserDesign {
  readonly on: boolean;
  readonly views: BrowserDesignViews;
}

export const BROWSER_DESIGN_VIEW_KEYS = {
  KeyX: "xray",
  KeyR: "rulers",
  KeyG: "grid",
  KeyC: "contrast",
} as const satisfies Record<string, keyof BrowserDesignViews>;

export const NO_DESIGN: BrowserDesign = {
  on: false,
  views: { xray: false, rulers: false, grid: false, contrast: false },
};

export type BrowserDesignChange =
  | { readonly kind: "on" }
  | { readonly kind: "off" }
  | { readonly kind: "view"; readonly view: keyof BrowserDesignViews; readonly shown: boolean };

/** Where a pick was taken: the renderer's `ExcerptSource` of kind `browser`. */
export interface BrowserPickSource {
  readonly kind: "browser";
  readonly url: string;
  readonly selector: string;
  readonly region?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface BrowserDesignPick {
  readonly source: BrowserPickSource;
  readonly text: string;
  readonly image: string | undefined;
}

export interface BrowserBridge {
  open(input: {
    surface: string;
    url: string;
    owner?: string | null;
  }): Promise<BrowserSurfaceState>;
  navigate(input: { surface: string; action: BrowserNavigationAction }): Promise<void>;
  menu(input: {
    surface: string;
    bookmarksVisible: boolean;
    x: number;
    y: number;
    owner: string | null;
  }): Promise<BrowserMenuAction | undefined>;
  perform(input: { surface: string; action: BrowserAction; owner: string | null }): Promise<void>;
  close(input: { surface: string }): Promise<void>;
  design(input: { surface: string; change: BrowserDesignChange }): Promise<void>;
  find(input: {
    surface: string;
    text: string;
    direction: "next" | "previous";
  }): Promise<BrowserFindResult>;
  cancelDownload(input: { surface: string; id: string }): Promise<void>;
  login(input: {
    surface: string;
    credentials?: { username: string; password: string };
  }): Promise<void>;
  history(input: { owner: string | null }): Promise<readonly BrowserHistoryEntry[]>;
  forgetHistory(input: { owner: string | null; url: string }): Promise<void>;
  shield(input: { surface: string; change: BrowserShieldChange }): Promise<void>;
  /** Gives the window's own page the keyboard, as when the person clicks a Browser tab's toolbar after its page had it. */
  focusWindow(): void;
  /** What a renderer from v0.4.1 or before calls in place of `focusWindow`: `focused` true does what it does. */
  setFocus(message: { readonly surface: string; readonly focused: boolean }): void;
  guests(): Promise<readonly BrowserGuest[]>;
  attach(input: { surface: string; webContentsId: number; generation: number }): Promise<void>;
  setShown(message: BrowserShownMessage): void;
  onEvent(listener: (event: BrowserEvent) => void): () => void;
}

export const BROWSER_CHANNELS = {
  open: "nyte-browser:open",
  navigate: "nyte-browser:navigate",
  menu: "nyte-browser:menu",
  perform: "nyte-browser:perform",
  close: "nyte-browser:close",
  design: "nyte-browser:design",
  find: "nyte-browser:find",
  cancelDownload: "nyte-browser:cancel-download",
  login: "nyte-browser:login",
  history: "nyte-browser:history",
  forgetHistory: "nyte-browser:forget-history",
  shield: "nyte-browser:shield",
  focusWindow: "nyte-browser:focus-window",
  guests: "nyte-browser:guests",
  attach: "nyte-browser:attach",
  setShown: "nyte-browser:set-shown",
  onEvent: "nyte-browser:event",
} as const satisfies Record<Exclude<keyof BrowserBridge, "setFocus">, `nyte-browser:${string}`>;

/** The agent's pages are surfaces named after their chat and page, so the chat's workbench finds them. */
export function agentSurface(chat: string, page: string): string {
  return `agent:${chat}:${page}`;
}

/** The address as an http or https URL, or undefined when it is no web address. */
export function webUrl(input: string): string | undefined {
  const url = URL.parse(input.trim());

  return url?.protocol === "https:" || url?.protocol === "http:" ? url.href : undefined;
}
