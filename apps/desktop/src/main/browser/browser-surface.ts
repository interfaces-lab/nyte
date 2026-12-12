import type { BrowserWindow, Session, WebContents } from "electron";
import type {
  BrowserDesign,
  BrowserEvent,
  BrowserGuest,
  BrowserKey,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import { holderKey } from "../../shared/browser-agent.ts";
import type { BrowserHolder, HostWindow } from "../../shared/browser-agent.ts";
import { surfaceSecurity, webUrl } from "./browser-policy.ts";
import type { SurfaceRuntime } from "./browser-runtime.ts";

export interface GuestSession {
  readonly session: Session;
  readonly partition: string;
}

export interface BrowserSurfacesDependencies {
  readonly window: (id: HostWindow | undefined) => BrowserWindow | undefined;
  readonly emit: (event: BrowserEvent, window?: HostWindow) => void;
  readonly pagePreload: string;
  readonly forwardKey: (input: {
    readonly surface: string;
    readonly window: HostWindow;
    readonly contents: WebContents;
    readonly key: BrowserKey;
  }) => void;
}

export interface HostingWindow {
  readonly id: HostWindow;
  readonly window: BrowserWindow;
}

export interface Surface {
  readonly id: string;
  readonly holders: Map<string, BrowserHolder>;
  readonly runtime: SurfaceRuntime;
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
  fullscreen: boolean;
  windowWasWindowed: boolean;
  readonly deniedPermissions: Set<string>;
  readonly crashes: number[];
  popup: BrowserWindow | undefined;
  paused: boolean;
  readonly pressed: BrowserKey[];
  design: BrowserDesign;
  published:
    | { readonly state: BrowserSurfaceState; readonly window: HostWindow | undefined }
    | undefined;
}

export interface SurfaceRegistry {
  readonly dependencies: BrowserSurfacesDependencies;
  publish(surface: Surface): void;
  notify(surface: Surface, event: BrowserEvent): void;
  load(surface: Surface, url: string): void;
  reclaimIdle(): void;
  forwardKey(surface: Surface, contents: WebContents, key: BrowserKey): void;
}

export function countHolders(
  surface: Pick<Surface, "holders">,
  kind: BrowserHolder["kind"],
): number {
  return [...surface.holders.values()].filter((holder) => holder.kind === kind).length;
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

export function dropWindowHolders(
  page: HeldPage,
  window: HostWindow,
): ReturnType<typeof dropHolder> {
  return dropHolder(page, { kind: "tab", window });
}

export function leaveWindow(page: HeldPage, window: HostWindow): ReturnType<typeof dropHolder> {
  if (page.home === window) {
    page.home = undefined;
    page.visible = false;
  }

  return dropWindowHolders(page, window);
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

export function surfaceState(surface: Surface): BrowserSurfaceState {
  const contents = liveGuest(surface);
  const url = guestAddress(surface) ?? surface.address ?? "";

  return {
    url,
    title: contents?.getTitle() ?? "",
    loading: contents?.isLoading() ?? (url !== "" && surface.error === undefined),
    canGoBack: contents?.navigationHistory.canGoBack() ?? false,
    canGoForward: contents?.navigationHistory.canGoForward() ?? false,
    secure: surfaceSecurity(url),
    error: surface.error,
    agentHolders: countHolders(surface, "session"),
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
