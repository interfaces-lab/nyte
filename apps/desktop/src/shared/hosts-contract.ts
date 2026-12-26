/** Another machine's Nyte server this app paired with. */
export interface ShellHost {
  readonly id: string;
  readonly name: string;
}

/** Where a window or a move points: a host's ID, or null for the server on this machine. */
export type HostPick = string | null;

/** Names the chat a window opens on, in its URL. */
export const OPENING_PARAM = "open-chat";

export type PairingStep =
  | { readonly kind: "asking"; readonly host: string }
  | { readonly kind: "code"; readonly host: string; readonly code: string };

export type PairingEnd =
  | { readonly kind: "paired"; readonly host: ShellHost }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly message: string };

/** What a window keeps for the whole app, by its localStorage key. */
export type Preferences = Readonly<Record<string, string>>;

export interface LeftBehind {
  readonly path: string;
  readonly reason: string;
}

/** Uncommitted work in this machine's checkout of the repository a window on another host shows. */
export interface ChangesHere {
  readonly folder: string;
  readonly files: number;
}

export interface BringEnd {
  readonly folder: string;
  readonly left: readonly LeftBehind[];
}

export type MoveChatEnd =
  | { readonly kind: "moved"; readonly chat: string; readonly left: readonly LeftBehind[] }
  | { readonly kind: "no-project"; readonly remote: string; readonly path: string };

export type LandEnd =
  | {
      readonly kind: "landed";
      readonly move: string;
      readonly folder: string;
      readonly branch: string;
      readonly files: number;
      /** The branch also holds the edits that travelled, because the agent's change builds on them. */
      readonly mixed: boolean;
      readonly left: readonly LeftBehind[];
    }
  | { readonly kind: "no-project"; readonly remote: string };

export interface ApplyEnd {
  readonly kind: "applied" | "conflicts";
  readonly files: readonly string[];
}

export interface HostsBridge {
  /** The host this window shows, or null when it shows this machine. */
  readonly current: ShellHost | null;
  /** The app's preferences when the page loaded, or null when no window has shared any. */
  readonly preferences: Preferences | null;
  sharePreference(key: string, value: string): void;
  onPreference(listener: (key: string, value: string) => void): () => void;
  list(): Promise<readonly ShellHost[]>;
  onChange(listener: (hosts: readonly ShellHost[]) => void): () => void;
  show(host: HostPick, chat?: string): Promise<void>;
  pair(link: string): Promise<PairingEnd>;
  onPairing(listener: (step: PairingStep) => void): () => void;
  cancelPairing(): void;
  remove(host: string): Promise<void>;
  /** Finds this machine's checkout of the repository in a folder of the window's host. */
  changesHere(folder: string): Promise<ChangesHere | null>;
  /** Opens this machine's uncommitted work in a new worktree on the window's host. */
  bring(input: {
    readonly chat: string;
    readonly from: string;
    readonly to: string;
  }): Promise<BringEnd>;
  moveChat(input: {
    readonly chat: string;
    readonly folder: string;
    readonly host: HostPick;
  }): Promise<MoveChatEnd>;
  clone(input: {
    readonly host: HostPick;
    readonly url: string;
    readonly path: string;
  }): Promise<void>;
  /** Puts what a folder on the window's host changed on a new branch in this machine's checkout. */
  land(folder: string): Promise<LandEnd>;
  apply(input: { readonly move: string; readonly folder: string }): Promise<ApplyEnd>;
}

export const HOSTS_CHANNELS = {
  start: "nyte-hosts:start",
  sharePreference: "nyte-hosts:share-preference",
  onPreference: "nyte-hosts:preference-changed",
  list: "nyte-hosts:list",
  onChange: "nyte-hosts:changed",
  show: "nyte-hosts:show",
  pair: "nyte-hosts:pair",
  onPairing: "nyte-hosts:pairing",
  cancelPairing: "nyte-hosts:cancel-pairing",
  remove: "nyte-hosts:remove",
  changesHere: "nyte-hosts:changes-here",
  bring: "nyte-hosts:bring",
  moveChat: "nyte-hosts:move-chat",
  clone: "nyte-hosts:clone",
  land: "nyte-hosts:land",
  apply: "nyte-hosts:apply",
} as const satisfies Record<
  "start" | Exclude<keyof HostsBridge, "current" | "preferences">,
  `nyte-hosts:${string}`
>;

export interface HostsStart {
  readonly current: ShellHost | null;
  readonly preferences: Preferences | null;
}
