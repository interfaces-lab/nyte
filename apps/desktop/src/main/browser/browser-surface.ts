import type { BrowserWindow, Session, WebContents } from "electron";
import { webUrl } from "../../shared/browser-contract.ts";
import type {
  BrowserDesign,
  BrowserEmulation,
  BrowserEvent,
  BrowserFindResult,
  BrowserGuest,
  BrowserKey,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import type { BrowserHistoryStore } from "./browser-history.ts";
import type { BrowserShieldStore } from "./browser-shield.ts";
import { holderKey } from "../../shared/browser-agent.ts";
import type { BrowserHolder, BrowserOwner, HostWindow } from "../../shared/browser-agent.ts";
import { surfaceSecurity } from "./browser-policy.ts";
import type { PageDialogs } from "./page-dialogs.ts";

export interface GuestSession {
  readonly session: Session;
  readonly partition: string;
  readonly trustedCertificateHosts: Set<string>;
}

export interface BrowserSurfacesDependencies {
  readonly window: (id: HostWindow | undefined) => BrowserWindow | undefined;
  readonly emit: (event: BrowserEvent, window?: HostWindow) => void;
  readonly filterListPath: string;
  readonly shield: BrowserShieldStore;
  readonly history: BrowserHistoryStore;
  readonly pagePreload: string;
  readonly forwardKey: (input: {
    readonly surface: string;
    readonly window: HostWindow;
    readonly contents: WebContents;
    readonly key: BrowserKey;
  }) => void;
}

interface HostingWindow {
  readonly id: HostWindow;
  readonly window: BrowserWindow;
}

export interface Surface {
  readonly id: string;
  readonly holders: Map<string, BrowserHolder>;
  /**
   * The page's latest 500 console messages, oldest first, each as `[level] message`. The agent's
   * console step reads them.
   */
  readonly consoleLines: string[];
  readonly dialogs: PageDialogs;
  /** Does the toolbar's last navigation again, for a page that asked to keep unsaved changes. */
  leave: (() => void) | undefined;
  /** The person said to leave the page and lose its unsaved changes. */
  leaving: boolean;
  readonly guestSession: GuestSession;
  guest: WebContents | undefined;
  readonly waiting: Set<(guest: WebContents | undefined) => void>;
  generation: number;
  address: string | undefined;
  zoom: number;
  visible: boolean;
  home: HostWindow | undefined;
  host: HostingWindow | undefined;
  destroyed: boolean;
  operations: number;
  captures: number;
  lastUse: number;
  error: BrowserSurfaceState["error"];
  blocked: number;
  /** The folder whose Browser tabs opened the page; its visits go to that folder's history. */
  owner: BrowserOwner;
  fullscreen: boolean;
  windowWasWindowed: boolean;
  readonly deniedPermissions: Set<string>;
  readonly crashes: number[];
  popup: BrowserWindow | undefined;
  find:
    | { readonly request: number; readonly resolve: (result: BrowserFindResult) => void }
    | undefined;
  findText: string;
  paused: boolean;
  readonly pressed: BrowserKey[];
  login: ((username?: string, password?: string) => void) | undefined;
  untrustedHost: string | undefined;
  visited: string | undefined;
  design: BrowserDesign;
  emulation: BrowserEmulation;
  /** The name agents know the Browser tab by while the person shares it with their folder. */
  shared: string | undefined;
  /** A page the person shares kept their unsaved changes instead of leaving for an agent. */
  stayed: boolean;
  published:
    | { readonly state: BrowserSurfaceState; readonly window: HostWindow | undefined }
    | undefined;
}

export interface SurfaceRegistry {
  readonly dependencies: BrowserSurfacesDependencies;
  blocking(url: string): BrowserSurfaceState["blocking"];
  blockedStyles(url: string): string;
  publish(surface: Surface): void;
  notify(surface: Surface, event: BrowserEvent): void;
  load(surface: Surface, url: string): void;
  remember(surface: Surface, url: string): void;
  reclaimIdle(): void;
  forwardKey(surface: Surface, contents: WebContents, key: BrowserKey): void;
}

export function countHolders(
  surface: Pick<Surface, "holders">,
  kind: BrowserHolder["kind"],
): number {
  return [...surface.holders.values()].filter((holder) => holder.kind === kind).length;
}

/** Whether an agent is at work in the page now, its own or one the person shares. */
export function agentWorks(surface: Surface): boolean {
  return (
    surface.operations > 0 && (surface.shared !== undefined || countHolders(surface, "session") > 0)
  );
}

export function followsTabPolicy(surface: Pick<Surface, "holders">): boolean {
  return countHolders(surface, "tab") > 0;
}

type HeldPage = Pick<Surface, "holders" | "home" | "visible">;

export function reportVisibility(
  page: HeldPage,
  window: HostWindow,
  visible: boolean,
): "ignored" | "kept" | "moved" {
  if (page.home === window) {
    page.visible = visible;

    return "kept";
  }

  if (!visible) return "ignored";
  page.home = window;
  page.visible = true;

  return "moved";
}

export function dropHolder(page: HeldPage, holder: BrowserHolder): "absent" | "held" | "unheld" {
  if (!page.holders.delete(holderKey(holder))) return "absent";

  return page.holders.size === 0 ? "unheld" : "held";
}

export function leaveWindow(page: HeldPage, window: HostWindow): ReturnType<typeof dropHolder> {
  if (page.home === window) {
    page.home = undefined;
    page.visible = false;
  }

  return dropHolder(page, { kind: "tab", window });
}

export function liveGuest(surface: Pick<Surface, "guest"> | undefined): WebContents | undefined {
  const contents = surface?.guest;

  return contents === undefined || contents.isDestroyed() ? undefined : contents;
}

function guestAddress(surface: Surface): string | undefined {
  const url = liveGuest(surface)?.getURL();

  return url === undefined ? undefined : webUrl(url);
}

export function pageAddress(surface: Surface): string | undefined {
  return guestAddress(surface) ?? surface.address;
}

export function surfaceState(
  surface: Surface,
  blocking: (url: string) => BrowserSurfaceState["blocking"],
): BrowserSurfaceState {
  const contents = liveGuest(surface);
  const url = guestAddress(surface) ?? surface.address ?? "";

  return {
    url,
    title: contents?.getTitle() ?? "",
    loading: contents?.isLoading() ?? (url !== "" && surface.error === undefined),
    canGoBack: contents?.navigationHistory.canGoBack() ?? false,
    canGoForward: contents?.navigationHistory.canGoForward() ?? false,
    secure: surfaceSecurity(url),
    blocking: blocking(url),
    blocked: surface.blocked,
    error: surface.error,
    agentHolders: countHolders(surface, "session"),
    shared: surface.shared !== undefined,
    emulation: surface.emulation,
    fullscreen: contents !== undefined && surface.fullscreen,
    deniedPermissions: [...surface.deniedPermissions],
    design: surface.design,
  };
}

export function surfaceGuest(surface: Surface): BrowserGuest {
  return {
    surface: surface.id,
    partition: surface.guestSession.partition,
    generation: surface.generation,
    painting: surface.operations > 0 || surface.captures > 0,
  };
}
