import type { WebContents } from "electron";
import type { BrowserEvent } from "../../shared/browser-contract.ts";
import type { BrowserHolder } from "../../shared/browser-agent.ts";
import { webUrl } from "./browser-policy.ts";
import { liveGuest, pageAddress } from "./browser-surface.ts";
import type { Surface } from "./browser-surface.ts";

export interface AgentSurfaces {
  readonly emit: (event: BrowserEvent) => void;
  surface(id: string): Surface | undefined;
  retain(id: string, holder: BrowserHolder): Surface;
  release(id: string, holder: BrowserHolder): void;
  load(surface: Surface, url: string): void;
  place(surface: Surface): void;
  guest(surface: Surface, signal?: AbortSignal): Promise<WebContents | undefined>;
  reclaimIdle(): void;
  touch(surface: Surface): void;
}

/** No app window hosts the page, so there is nothing to drive it in. */
export const NO_WINDOW =
  "No Nyte window is open to show the browser in. Open a Nyte window and try again.";

/**
 * Holds a page for a chat's agent and points it at `url`, telling the windows so the chat's
 * workbench opens a Browser tab on it. The old `SurfaceAgent.open`.
 */
export function openAgentPage(
  surfaces: AgentSurfaces,
  input: { readonly chat: string; readonly surface: string; readonly url: string },
): Surface | undefined {
  const target = webUrl(input.url);

  if (target === undefined) return undefined;

  const surface = surfaces.retain(input.surface, { kind: "session", session: input.chat });

  if (pageAddress(surface) !== target || surface.error !== undefined) {
    surfaces.load(surface, target);
  }
  surfaces.emit({
    kind: "browser_agent_opened",
    chat: input.chat,
    surface: surface.id,
    url: target,
  });

  return surface;
}

/**
 * Runs one agent step on the page's guest, keeping it painting meanwhile. Waits for a window to
 * host the guest, and answers `closed` when none does in time. The old `SurfaceAgent.operate`.
 */
export async function operate<T>(
  surfaces: AgentSurfaces,
  surface: Surface,
  closed: T,
  signal: AbortSignal | undefined,
  run: (contents: WebContents) => Promise<T>,
): Promise<T> {
  surface.operations += 1;
  surfaces.touch(surface);
  surfaces.place(surface);

  try {
    const contents = await surfaces.guest(surface, signal);

    if (contents === undefined || contents.isDestroyed()) return closed;
    contents.setBackgroundThrottling(false);
    surfaces.reclaimIdle();

    return await run(contents);
  } finally {
    surface.operations -= 1;
    surfaces.touch(surface);
    if (surface.operations === 0) liveGuest(surface)?.setBackgroundThrottling(true);

    surfaces.place(surface);
    surfaces.reclaimIdle();
  }
}
