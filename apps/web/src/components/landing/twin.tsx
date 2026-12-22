import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";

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

export type TwinScheme = "light" | "dark" | "inherit";

export interface TwinSceneInfo {
  readonly width: number;
  readonly height: number;
  readonly length: number;
  readonly rest: number;
  readonly frames: readonly number[];
}

export interface TwinFrames {
  readonly version: 2;
  readonly width: number;
  readonly height: number;
  readonly length: number;
  readonly rest: number;
  readonly defs: string;
  readonly frames: readonly { readonly t: number; readonly html: string }[];
}

export interface TwinHandle {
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

export interface TwinProps {
  readonly scene: TwinScene;
  readonly label: string;
  readonly frames?: TwinFrames;
  readonly at?: number;
  readonly mode?: "still" | "once" | "loop" | "scrub";
  readonly interactive?: boolean;
  readonly scheme?: TwinScheme;
  readonly fps?: number;
  readonly onMount?: (twin: TwinHandle, scene: TwinSceneInfo) => (() => void) | void;
  readonly className?: string;
}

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
