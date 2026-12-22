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
  /** Whether the person shares this Browser tab with the agents of its folder. */
  readonly shared: boolean;
  readonly emulation: BrowserEmulation;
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

export type BrowserMenuAction =
  | BrowserAction
  | "hard-reload"
  | "toggle-bookmarks"
  | "close-tabs"
  | "chat-screenshot"
  | "chat-console";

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
    }
  | {
      kind: "browser_agent_closed";
      /** The page an agent closed; the Browser tab showing it closes too. */
      surface: string;
    };

export interface BrowserDesignViews {
  readonly xray: boolean;
  readonly rulers: boolean;
  readonly grid: boolean;
  readonly contrast: boolean;
  /** Asks for a comment on each pick before it goes to the chat. */
  readonly comment: boolean;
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
  KeyM: "comment",
} as const satisfies Record<string, keyof BrowserDesignViews>;

export const NO_DESIGN: BrowserDesign = {
  on: false,
  views: { xray: false, rulers: false, grid: false, contrast: false, comment: false },
};

/** A screen size a page is shown at. */
export interface BrowserDevice {
  readonly width: number;
  readonly height: number;
  /** Lays the page out as a phone or tablet does, with a touch screen. */
  readonly mobile: boolean;
}

/** What a page is told about its screen in place of the truth; null leaves a part alone. */
export interface BrowserEmulation {
  readonly device: BrowserDevice | null;
  readonly scheme: "light" | "dark" | null;
}

export const NO_EMULATION: BrowserEmulation = { device: null, scheme: null };

export type BrowserDesignChange =
  | { readonly kind: "on" }
  | { readonly kind: "off" }
  | { readonly kind: "view"; readonly view: keyof BrowserDesignViews; readonly shown: boolean };

/** Where a pick was taken: the renderer's `ExcerptSource` of kind `browser`. */
export interface BrowserPickSource {
  readonly kind: "browser";
  readonly url: string;
  readonly selector: string;
  /** The whole page rather than one element: what it shows, or its console. */
  readonly part?: "page" | "console";
  /** What the person wrote about it, for the agent to act on. */
  readonly comment?: string;
  readonly region?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

/** Something of a page to add to the chat. */
export interface BrowserExcerpt {
  readonly source: BrowserPickSource;
  readonly text: string;
  readonly image: string | undefined;
}

export interface BrowserDesignPick extends BrowserExcerpt {
  /** Where the pick is in the guest's view, in its unscaled pixels. */
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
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
  /** Shares a Browser tab with the agents of its folder, or stops sharing it. */
  share(input: { surface: string; shared: boolean }): Promise<void>;
  emulate(input: { surface: string; emulation: BrowserEmulation }): Promise<void>;
  /** Reads what the page shows, or the end of its console, for the chat. */
  excerpt(input: { surface: string; part: "page" | "console" }): Promise<BrowserExcerpt>;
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
  share: "nyte-browser:share",
  emulate: "nyte-browser:emulate",
  excerpt: "nyte-browser:excerpt",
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
