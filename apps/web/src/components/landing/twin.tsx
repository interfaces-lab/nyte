import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";

/** A scene in the twin bundle, `public/landing/twin/`, which the lab's `twin:bundle` builds. */
export type TwinScene =
  | "hero"
  | "hero-phone"
  | "agents"
  | "machines"
  | "clients-mac"
  | "clients-phone"
  | "clients-terminal"
  | "drive-print"
  | "drive-exit"
  | "drive-read"
  | "drive-steer"
  | "drive-watch"
  | "steer"
  | "drop"
  | "paste"
  | "night"
  | "wall"
  | "bento-steer"
  | "bento-phone"
  | "bento-changes"
  | "bento-browser"
  | "bento-tui"
  | "bento-subagents";

/** The colour scheme a twin draws in. `inherit` follows the page's `color-scheme`. */
export type TwinScheme = "light" | "dark" | "inherit";

/** A scene's size in CSS pixels, its clock, and the times its frames file keeps. */
export interface TwinSceneInfo {
  readonly width: number;
  readonly height: number;
  readonly length: number;
  readonly rest: number;
  readonly frames: readonly number[];
}

/**
 * A scene's frames file, `public/landing/twin/frames/<scene>.json`: its server HTML at each kept
 * time, and `defs`, the graphics those frames share, which the page puts in once with
 * {@linkcode TwinDefs}.
 */
export interface TwinFrames {
  readonly version: 2;
  readonly width: number;
  readonly height: number;
  readonly length: number;
  readonly rest: number;
  readonly defs: string;
  readonly frames: readonly { readonly t: number; readonly html: string }[];
}

/** A mounted twin, as the bundle's `mount` returns it. */
export interface TwinHandle {
  /** Draws the scene at `t` on its clock. Under reduced motion it steps to the nearest kept frame. */
  setTime(t: number): void;
  setScheme(scheme: TwinScheme): void;
  destroy(): void;
}

interface TwinModule {
  mount(
    element: HTMLElement,
    scene: TwinScene,
    options?: {
      readonly scheme?: TwinScheme;
      readonly reducedMotion?: boolean;
      readonly fps?: number;
      readonly interactive?: boolean;
    },
  ): TwinHandle;
  readonly scenes: Readonly<Record<TwinScene, TwinSceneInfo>>;
}

interface Manifest {
  readonly js: string;
  readonly css: string;
}

const MANIFEST = Object.values(
  import.meta.glob<Manifest>("/public/landing/twin/manifest.json", {
    eager: true,
    import: "default",
  }),
)[0];

let bundle: Promise<TwinModule> | undefined;

function loadBundle(): Promise<TwinModule> {
  if (MANIFEST === undefined) {
    return Promise.reject(
      new Error("The twin isn't built. Run `pnpm --dir packages/lab twin:bundle`."),
    );
  }
  bundle ??= import(/* @vite-ignore */ new URL(MANIFEST.js, location.href).href);
  return bundle;
}

function nearest(frames: TwinFrames, at: number | undefined): string {
  const target = at ?? frames.rest;
  let best = frames.frames[0];

  for (const frame of frames.frames) {
    if (best === undefined || Math.abs(frame.t - target) < Math.abs(best.t - target)) best = frame;
  }

  return best?.html ?? "";
}

function useServerHtml(id: string, server: () => string): string {
  const [html] = useState(
    () =>
      server() ||
      (typeof document === "undefined" ? "" : (document.getElementById(id)?.innerHTML ?? "")),
  );

  return html;
}

function pageScheme(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

const SPRITE = "<svg data-icon-sprite";

function mergeDefs(frames: readonly (TwinFrames | undefined)[]): string {
  let sprite = false;

  return frames
    .map((scene) => {
      const defs = scene?.defs ?? "";
      if (!defs.startsWith(SPRITE)) return defs;
      const end = defs.indexOf("</svg>") + "</svg>".length;
      if (defs.lastIndexOf("<svg", end - 1) !== 0) return defs;
      if (!sprite) {
        sprite = true;
        return defs;
      }
      return defs.slice(end);
    })
    .join("");
}

/**
 * The graphics a page's scenes share, put in the page once, beside every `Twin` that draws them.
 * It draws nothing itself. Pass the same `frames` the twins get: one scene's, or every scene's on
 * the page, which share one copy of the file-icon sprite.
 */
export function TwinDefs({
  frames,
}: {
  readonly frames: TwinFrames | readonly (TwinFrames | undefined)[] | undefined;
}): ReactElement {
  const id = useId();
  const html = useServerHtml(id, () =>
    mergeDefs(frames === undefined || "defs" in frames ? [frames] : frames),
  );

  return (
    <div
      id={id}
      aria-hidden="true"
      className="pointer-events-none absolute size-0 overflow-hidden"
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** The props of {@linkcode Twin}. */
export interface TwinProps {
  /** The scene to draw. */
  readonly scene: TwinScene;
  /** What the twin shows, for screen readers. The twin itself is hidden from them. */
  readonly label: string;
  /**
   * The scene's frames file, read on the server only, so a route carries only the scenes it shows:
   *
   * ```ts
   * const frames = createIsomorphicFn()
   *   .server(() => Object.values(import.meta.glob<TwinFrames>(
   *     "/public/landing/twin/frames/wall.json", { eager: true, import: "default" }))[0])
   *   .client(() => undefined);
   * ```
   *
   * Without it the server draws nothing and the box waits for the bundle.
   */
  readonly frames?: TwinFrames;
  /** The time whose kept frame the server shows, on the scene's clock. Its rest frame by default. */
  readonly at?: number;
  /**
   * `still` shows the server's frame and never loads the bundle. `once` mounts the bundle and
   * plays from rest to the scene's end, once. `loop` plays from rest round and round while the box
   * is on screen and the tab is visible, and pauses otherwise. `scrub` mounts it and hands it to
   * `onMount` to drive. Under reduced motion `once` and `loop` hold the rest frame. `once` by
   * default.
   */
  readonly mode?: "still" | "once" | "loop" | "scrub";
  /**
   * Lets the pointer reach the scene: the bundle mounts it with `interactive: true` and the box
   * isn't `inert`, so a scene with hover states, such as `wall`, answers them. It stays hidden
   * from screen readers, behind `label`.
   */
  readonly interactive?: boolean;
  /** The colour scheme. By default it follows the page's theme, the `dark` class on `<html>`. */
  readonly scheme?: TwinScheme;
  /** How many distinct frames per unit of the scene's clock `setTime` draws at most. */
  readonly fps?: number;
  /**
   * Called once the bundle has mounted the scene, with its handle and its clock. Return a function
   * to undo what it set up; it runs before the twin is destroyed.
   */
  readonly onMount?: (twin: TwinHandle, scene: TwinSceneInfo) => (() => void) | void;
  readonly className?: string;
}

/**
 * A live twin from the prebuilt bundle in `public/landing/twin/`. The server inlines the scene's
 * kept frame nearest `at` from `frames`, so the page reads right before any script and without
 * JavaScript. When the box nears the viewport the client loads the bundle, named with its hash by
 * `manifest.json`, and mounts the scene over that frame. Twin source never enters this app: the
 * bundle is built in the lab.
 *
 * @example
 * <Twin scene="wall" frames={sceneFrames("wall")} mode="loop" interactive label="…" />
 */
export function Twin({
  scene,
  label,
  frames,
  at,
  mode = "once",
  interactive = false,
  scheme,
  fps,
  onMount,
  className,
}: TwinProps): ReactElement {
  const id = useId();
  const host = useRef<HTMLDivElement>(null);
  const html = useServerHtml(id, () => (frames === undefined ? "" : nearest(frames, at)));

  useMountEffect(() => {
    const element = host.current;

    if (element === null || mode === "still") return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let twin: TwinHandle | undefined;
    let undo: (() => void) | void;
    let theme: MutationObserver | undefined;
    let looping: (() => void) | undefined;
    let frame = 0;
    let gone = false;

    const play = (info: TwinSceneInfo, handle: TwinHandle): void => {
      const start = performance.now();
      const tick = (now: number): void => {
        const t = info.rest + (now - start) / 1000;
        handle.setTime(Math.min(t, info.length));
        frame = t < info.length ? requestAnimationFrame(tick) : 0;
      };
      frame = requestAnimationFrame(tick);
    };

    const loop = (info: TwinSceneInfo, handle: TwinHandle): (() => void) => {
      let clock = info.rest;
      let last: number | undefined;
      let seen = false;
      const tick = (now: number): void => {
        if (last !== undefined) clock = (clock + (now - last) / 1000) % info.length;
        last = now;
        handle.setTime(clock);
        frame = requestAnimationFrame(tick);
      };
      const sync = (): void => {
        const run = seen && document.visibilityState === "visible";
        if (run && frame === 0) {
          last = undefined;
          frame = requestAnimationFrame(tick);
        } else if (!run && frame !== 0) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
      };
      const view = new IntersectionObserver(([entry]) => {
        seen = entry?.isIntersecting ?? false;
        sync();
      });
      view.observe(element);
      document.addEventListener("visibilitychange", sync);

      return () => {
        view.disconnect();
        document.removeEventListener("visibilitychange", sync);
      };
    };

    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        near.disconnect();
        void loadBundle().then((module) => {
          if (gone) return;
          const info = module.scenes[scene];
          const mounted = module.mount(element, scene, {
            scheme: scheme ?? pageScheme(),
            reducedMotion: still,
            fps,
            interactive,
          });
          twin = mounted;

          if (scheme === undefined) {
            theme = new MutationObserver(() => mounted.setScheme(pageScheme()));
            theme.observe(document.documentElement, { attributeFilter: ["class"] });
          }
          undo = onMount?.(mounted, info);

          if (still || info.length <= 0) return;
          if (mode === "once") play(info, mounted);
          if (mode === "loop") looping = loop(info, mounted);
        });
      },
      { rootMargin: "50% 0px" },
    );
    near.observe(element);

    return () => {
      gone = true;
      near.disconnect();
      theme?.disconnect();
      looping?.();
      cancelAnimationFrame(frame);
      undo?.();
      twin?.destroy();
    };
  });

  return (
    <div role="img" aria-label={label} className={className}>
      {MANIFEST !== undefined && <link rel="stylesheet" href={MANIFEST.css} precedence="twin" />}
      <div
        id={id}
        ref={host}
        inert={!interactive}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
