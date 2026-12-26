import type { BrowserWindow, Session, WebContents } from "electron";
import type {
  BrowserDesign,
  BrowserEmulation,
  BrowserEvent,
  BrowserFindResult,
  BrowserGuest,
  BrowserKey,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import { pageUrl } from "../../shared/file-preview.ts";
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
  readonly preview: (request: Request) => Promise<Response>;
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
  readonly consoleLines: string[];
  readonly dialogs: PageDialogs;
  leave: (() => void) | undefined;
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
  agentLeftAt: number;
  captures: number;
  lastUse: number;
  error: BrowserSurfaceState["error"];
  blocked: number;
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
  shared: string | undefined;
  driver: string | undefined;
  stayed: boolean;
  downloadBlocked: boolean;
  allowedDownload: string | undefined;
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

type AgentUse = Pick<Surface, "holders" | "operations" | "shared">;

export function agentWorks(surface: AgentUse): boolean {
  return (
    surface.operations > 0 && (surface.shared !== undefined || countHolders(surface, "session") > 0)
  );
}

export function followsTabPolicy(surface: Pick<Surface, "holders">): boolean {
  return countHolders(surface, "tab") > 0;
}

const CLICK_LASTS_MS = 5000;

export function mayDownload(
  surface: AgentUse & Pick<Surface, "agentLeftAt" | "allowedDownload">,
  item: { readonly url: string; readonly clicked: boolean; readonly at: number },
): boolean {
  if (!followsTabPolicy(surface)) return false;

  if (surface.allowedDownload === item.url) return true;

  if (agentWorks(surface)) return false;

  return (
    countHolders(surface, "session") === 0 ||
    (item.clicked && item.at - surface.agentLeftAt > CLICK_LASTS_MS)
  );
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

  return url === undefined ? undefined : pageUrl(url);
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
    driver: surface.driver,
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
