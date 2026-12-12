import type { WebContents } from "electron";
import type { HostEvent } from "@nyte-ai/app/contract/bridge.ts";
import type { SessionId } from "@nyte-ai/sdk";
import { sessionSurfaceId } from "@nyte-ai/plugin/core/browser-client";
import { ownerPath } from "../../shared/browser-agent.ts";
import type {
  BrowserActionResult,
  BrowserAgent,
  BrowserHolder,
  BrowserOwner,
} from "../../shared/browser-agent.ts";
import { webUrl } from "./browser-policy.ts";
import {
  CLOSED,
  performCapture,
  performClick,
  performEvaluate,
  performPress,
  performScroll,
  performType,
  performWait,
  takeSnapshot,
  waitForLoad,
} from "./browser-runtime.ts";
import { liveGuest, pageAddress } from "./browser-surface.ts";
import type { Surface } from "./browser-surface.ts";

export interface AgentSurfaces {
  readonly emit: (event: HostEvent) => void;
  surface(id: string): Surface | undefined;
  retain(id: string, holder: BrowserHolder, owner: BrowserOwner): Surface;
  release(id: string, holder: BrowserHolder): void;
  load(surface: Surface, url: string): void;
  place(surface: Surface): void;
  guest(surface: Surface, signal?: AbortSignal): Promise<WebContents | undefined>;
  reclaimIdle(): void;
  touch(surface: Surface): void;
  windowShown(surface: Surface): boolean;
}

export class SurfaceAgent implements BrowserAgent {
  private readonly surfaces: AgentSurfaces;

  constructor(surfaces: AgentSurfaces) {
    this.surfaces = surfaces;
  }

  async open(input: Parameters<BrowserAgent["open"]>[0]): ReturnType<BrowserAgent["open"]> {
    const target = webUrl(input.url);

    if (target === undefined) return CLOSED;

    const surface = this.surfaces.retain(
      sessionSurfaceId(input.session),
      { kind: "session", session: input.session },
      input.owner,
    );

    if (pageAddress(surface) !== target || surface.error !== undefined) {
      this.surfaces.load(surface, target);
    }
    this.surfaces.emit({
      kind: "browser_agent_opened",
      owner: ownerPath(input.owner),
      surface: surface.id,
      url: target,
    });

    return this.operate(surface, CLOSED, input.signal, async (contents) => {
      await waitForLoad(contents, 10_000, input.signal, true);

      if (contents.isDestroyed()) return CLOSED;

      return { kind: "ok", state: await takeSnapshot(contents, surface.runtime) };
    });
  }

  async snapshot(
    input: Parameters<BrowserAgent["snapshot"]>[0],
  ): ReturnType<BrowserAgent["snapshot"]> {
    return this.act(input.session, undefined, async (contents, surface) => ({
      kind: "ok",
      state: await takeSnapshot(contents, surface.runtime, input.ref),
    }));
  }

  async click(input: Parameters<BrowserAgent["click"]>[0]): ReturnType<BrowserAgent["click"]> {
    return this.act(input.session, input.signal, (contents, surface) =>
      performClick(
        contents,
        surface.runtime,
        input.ref,
        input.button ?? "left",
        input.double ?? false,
        this.surfaces.windowShown(surface),
        input.signal,
      ),
    );
  }

  async type(input: Parameters<BrowserAgent["type"]>[0]): ReturnType<BrowserAgent["type"]> {
    this.session(input.session)?.pressed.splice(0);

    return this.act(input.session, input.signal, (contents, surface) =>
      performType(
        contents,
        surface.runtime,
        input.ref,
        input.text,
        input.clear ?? false,
        input.submit ?? false,
        this.surfaces.windowShown(surface),
        input.signal,
      ),
    );
  }

  async press(input: Parameters<BrowserAgent["press"]>[0]): ReturnType<BrowserAgent["press"]> {
    this.session(input.session)?.pressed.splice(0);

    return this.act(input.session, input.signal, (contents, surface) =>
      performPress(
        contents,
        surface.runtime,
        input.key,
        input.ref,
        this.surfaces.windowShown(surface),
        input.signal,
      ),
    );
  }

  async scroll(input: Parameters<BrowserAgent["scroll"]>[0]): ReturnType<BrowserAgent["scroll"]> {
    return this.act(input.session, input.signal, (contents, surface) =>
      performScroll(
        contents,
        surface.runtime,
        input,
        this.surfaces.windowShown(surface),
        input.signal,
      ),
    );
  }

  async wait(input: Parameters<BrowserAgent["wait"]>[0]): ReturnType<BrowserAgent["wait"]> {
    return this.act(input.session, input.signal, (contents, surface) =>
      performWait(contents, surface.runtime, input, input.signal),
    );
  }

  async console(
    input: Parameters<BrowserAgent["console"]>[0],
  ): ReturnType<BrowserAgent["console"]> {
    const surface = this.session(input.session);

    if (surface === undefined) return [];

    const entries = surface.runtime.consoleBuffer.slice(0, input.limit);

    if (input.clear) surface.runtime.consoleBuffer.length = 0;

    return entries;
  }

  async evaluate(
    input: Parameters<BrowserAgent["evaluate"]>[0],
  ): ReturnType<BrowserAgent["evaluate"]> {
    const surface = this.session(input.session);

    if (surface === undefined) {
      return { kind: "threw", message: "No page is open for this session" };
    }

    return this.operate(
      surface,
      { kind: "threw", message: "Page is closed" },
      undefined,
      (contents) => performEvaluate(contents, surface.runtime, input.expression, input.ref),
    );
  }

  async capture(
    input: Parameters<BrowserAgent["capture"]>[0],
  ): ReturnType<BrowserAgent["capture"]> {
    const surface = this.session(input.session);

    if (surface === undefined) return undefined;

    return this.operate(surface, undefined, undefined, (contents) => performCapture(contents));
  }

  release(input: Parameters<BrowserAgent["release"]>[0]): void {
    this.surfaces.release(sessionSurfaceId(input.session), {
      kind: "session",
      session: input.session,
    });
  }

  sessionSurfaceId(sessionId: SessionId): string {
    return sessionSurfaceId(sessionId);
  }

  private session(sessionId: SessionId): Surface | undefined {
    return this.surfaces.surface(sessionSurfaceId(sessionId));
  }

  private act(
    session: SessionId,
    signal: AbortSignal | undefined,
    run: (contents: WebContents, surface: Surface) => Promise<BrowserActionResult>,
  ): Promise<BrowserActionResult> {
    const surface = this.session(session);

    return surface === undefined
      ? Promise.resolve(CLOSED)
      : this.operate(surface, CLOSED, signal, (contents) => run(contents, surface));
  }

  private async operate<T>(
    surface: Surface,
    closed: T,
    signal: AbortSignal | undefined,
    run: (contents: WebContents) => Promise<T>,
  ): Promise<T> {
    surface.operations += 1;
    this.surfaces.touch(surface);
    this.surfaces.place(surface);

    try {
      const contents = await this.surfaces.guest(surface, signal);

      if (contents === undefined || contents.isDestroyed()) return closed;
      contents.setBackgroundThrottling(false);
      this.surfaces.reclaimIdle();

      return await run(contents);
    } finally {
      surface.operations -= 1;
      this.surfaces.touch(surface);
      if (surface.operations === 0) liveGuest(surface)?.setBackgroundThrottling(true);

      this.surfaces.place(surface);
      this.surfaces.reclaimIdle();
    }
  }
}
