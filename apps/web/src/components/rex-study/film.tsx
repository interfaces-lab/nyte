import { useState } from "react";
import type { ReactElement } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";

/**
 * The study's films and the lens pass that plays them, ported from Rex's page (`Re`, `lt`, `ft`,
 * `pt`, `mt` and `ht` in its page chunk). Each board is a short loop rendered by the lab's studio
 * (`packages/lab/src/studio/films/rex-study`) in up to three variants; the page picks one by the
 * card's shape and draws it through a WebGL pass that adds a monitor's fringes, subpixels, rows,
 * rolling band and grain.
 */
export type Board = "agents-at-work" | "every-machine";

type Variant = "wide" | "tall" | "square";

const BOARDS: Readonly<
  Record<Board, { readonly version: string; readonly grain: number; readonly light: boolean }>
> = {
  "agents-at-work": { version: "9669bf504c", grain: 0.045, light: false },
  "every-machine": { version: "3411e8f4f1", grain: 0.045, light: true },
};

const SIZES: Readonly<Record<Variant, { readonly width: number; readonly height: number }>> = {
  wide: { width: 2880, height: 1800 },
  tall: { width: 780, height: 1688 },
  square: { width: 2000, height: 2000 },
};

const TALL_BELOW = 0.86;

const GRAIN_FPS = 24;

const CODECS: readonly { readonly codec: string; readonly type: string }[] = [
  { codec: "h264", type: 'video/mp4; codecs="avc1.640033"' },
];

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 vUv;
uniform vec2 scale;
uniform vec2 crop;
void main() {
	// Cover the card with the film (object-fit: cover), the crop held where the card says
	// (object-position: crop, 0 to 1 across and down).
	vUv = scale * 0.5 + (1.0 - scale) * crop + (corner * 0.5) * scale * vec2(1.0, -1.0);
	gl_Position = vec4(corner, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D film;
uniform float seed;
uniform float grain;
uniform bool light;
/** Seconds, for the rolling band, and the canvas's height in its pixels. */
uniform float time;
uniform float height;

float hash(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}

// As if the film were shot off a monitor: a lens's colour fringes toward the edges, the
// monitor's subpixels and rows faintly showing through, and the soft band a camera catches
// rolling down a screen out of step with its refresh. All of it a touch, no more.
const float FRINGE = 0.0022;
const float SUBPIXELS = 0.07;
const float ROWS = 0.035;
const float BAND = 0.045;

void main() {
	vec2 off = (vUv - 0.5) * FRINGE;
	vec3 c = vec3(texture(film, vUv + off).r, texture(film, vUv).g, texture(film, vUv - off).b);
	float column = mod(floor(gl_FragCoord.x), 3.0);
	vec3 stripe = vec3(column == 0.0, column == 1.0, column == 2.0);
	c *= vec3(1.0 - SUBPIXELS) + SUBPIXELS * 3.0 * stripe;
	c *= 1.0 - ROWS * mod(floor(gl_FragCoord.y), 2.0) + ROWS * 0.5;
	float y = fract(1.0 - gl_FragCoord.y / height - time / 8.0);
	c *= 1.0 - BAND * exp(-pow((y - 0.5) * 5.0, 2.0));

	vec2 p = floor(gl_FragCoord.xy) + seed * vec2(113.1, 71.7);
	float n = (hash(p) + hash(p + vec2(57.3, 19.9))) - 1.0;
	float l = dot(c, vec3(0.299, 0.587, 0.114));
	if (light) color = vec4(c * (1.0 - grain * 0.6) + n * grain * 1.2, 1.0);
	else color = vec4(c + n * grain * mix(1.0, 0.45, l), 1.0);
}`;

async function pickCodec(): Promise<(typeof CODECS)[number] | null> {
  const probe = document.createElement("video");
  const { width, height } = SIZES.wide;

  for (const entry of CODECS) {
    if (probe.canPlayType(entry.type) === "") continue;
    if (entry.codec === "h264") return entry;
    try {
      const info = await navigator.mediaCapabilities.decodingInfo({
        type: "file",
        video: { contentType: entry.type, width, height, bitrate: 8e6, framerate: 30 },
      });
      if (info.supported && info.powerEfficient) return entry;
    } catch {
      continue;
    }
  }

  return null;
}

export function filmPath(board: Board, name: string): string {
  return `/landing/films/${board}/${name}.webp?v=${BOARDS[board].version}`;
}

export interface LensFilm {
  pause(paused: boolean): void;
  dispose(): void;
}

/**
 * Plays `board` into `canvas` through the lens pass (`ht`). `host` is the card the film covers;
 * its `--crop-x` and `--crop-y` hold the crop. With `rest`, the film waits on that second and
 * plays only while the card is all but fully in view. `still` is the picture the canvas shows
 * until the film has a frame. Resolves to null when there is no motion, WebGL 2 or codec.
 */
export async function createLensFilm(
  canvas: HTMLCanvasElement,
  options: {
    readonly host: HTMLElement;
    readonly board: Board;
    readonly motion: boolean;
    readonly onReady: () => void;
    readonly onLost: () => void;
    readonly square?: string;
    readonly rest?: number;
    readonly still?: HTMLImageElement;
  },
): Promise<LensFilm | null> {
  const { host, board, motion, onReady, onLost, square, still } = options;
  const rest = options.rest ?? null;
  const meta = BOARDS[board];

  if (!motion) return null;
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    premultipliedAlpha: false,
  });
  if (gl === null) return null;
  const codec = await pickCodec();
  if (codec === null) return null;

  const video = document.createElement("video");
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "auto";
  video.disablePictureInPicture = true;
  video.setAttribute("aria-hidden", "true");
  video.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;visibility:hidden;";
  host.insertBefore(video, canvas);

  let whole = false;
  let seeking = rest !== null;
  let paused = false;
  let visible = false;
  let started = false;
  let disposed = false;
  let variant: Variant | null = null;

  const follow = (): void => {
    if (visible && !paused && (rest === null || whole)) video.play().catch(() => undefined);
    else video.pause();
  };

  if (rest !== null) {
    video.addEventListener("loadedmetadata", () => {
      if (seeking) video.currentTime = Math.min(rest, Math.max(0, video.duration - 0.1));
    });
    video.addEventListener("seeked", () => {
      seeking = false;
    });
  }

  const wholly = new IntersectionObserver(
    ([entry]) => {
      whole = (entry?.intersectionRatio ?? 0) >= 0.97;
      follow();
    },
    { threshold: [0.9, 0.97, 1] },
  );

  const box = (): { width: number; height: number } => {
    const rect = host.getBoundingClientRect();
    return {
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height)),
    };
  };

  const source = (): void => {
    if (!started || variant === null) return;
    const src = `/landing/films/${board}/${variant}.${codec.codec}.mp4?v=${meta.version}`;
    if (video.getAttribute("src") === src) return;
    video.src = src;
    if (rest !== null && !whole) seeking = true;
    follow();
  };

  const choose = (): void => {
    const { width, height } = box();
    const next: Variant =
      square !== undefined && matchMedia(square).matches
        ? "square"
        : width / height < TALL_BELOW
          ? "tall"
          : "wide";
    if (next === variant) return;
    variant = next;
    source();
  };

  const loaded = (): Promise<void> =>
    document.readyState === "complete"
      ? Promise.resolve()
      : new Promise((done) => addEventListener("load", () => done(), { once: true }));

  const near = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      near.disconnect();
      void loaded().then(() => {
        if (disposed) return;
        started = true;
        source();
      });
    },
    { rootMargin: "100% 0px" },
  );

  const compile = (type: number, text: string): WebGLShader | null => {
    const shader = gl.createShader(type);
    if (shader === null) return null;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    return shader;
  };
  const program = gl.createProgram();
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  if (vertex === null || fragment === null) {
    video.remove();
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    video.remove();
    return null;
  }
  gl.useProgram(program);

  const corners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const uniform = {
    scale: gl.getUniformLocation(program, "scale"),
    crop: gl.getUniformLocation(program, "crop"),
    seed: gl.getUniformLocation(program, "seed"),
    grain: gl.getUniformLocation(program, "grain"),
    time: gl.getUniformLocation(program, "time"),
    height: gl.getUniformLocation(program, "height"),
  };
  gl.uniform1i(gl.getUniformLocation(program, "film"), 0);
  gl.uniform1f(uniform.grain, meta.grain);
  gl.uniform1i(gl.getUniformLocation(program, "light"), meta.light ? 1 : 0);

  const playable = (): boolean => video.readyState >= 2 && !seeking;
  const stillFits = (): boolean => {
    if (still === undefined || !still.complete || still.naturalWidth === 0 || variant === null) {
      return false;
    }
    const size = SIZES[variant];
    return Math.abs(still.naturalWidth / still.naturalHeight - size.width / size.height) < 0.01;
  };

  let shown: string | null = null;
  let dirty = true;
  let tick = -1;
  let frame = 0;
  let drawn = false;
  let fresh = false;

  const resize = (): void => {
    const { width, height } = box();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const pixelsWide = Math.round(width * ratio);
    const pixelsHigh = Math.round(height * ratio);
    if (pixelsWide !== canvas.width || pixelsHigh !== canvas.height) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
      gl.viewport(0, 0, pixelsWide, pixelsHigh);
      gl.uniform1f(uniform.height, pixelsHigh);
    }
    choose();
    if (variant === null) return;
    const size = SIZES[variant];
    const card = width / height;
    const film = size.width / size.height;
    gl.uniform2f(uniform.scale, card < film ? card / film : 1, card < film ? 1 : film / card);
    const style = getComputedStyle(host);
    const crop = (name: string): number => {
      const value = Number.parseFloat(style.getPropertyValue(name));
      return Number.isFinite(value) ? value / 100 : 0.5;
    };
    gl.uniform2f(uniform.crop, crop("--crop-x"), crop("--crop-y"));
    if (drawn && (playable() ? shown === "film" : shown === still?.currentSrc && stillFits())) {
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else {
      dirty = true;
    }
  };

  const onFrame = (): void => {
    fresh = true;
    if (!disposed) video.requestVideoFrameCallback(onFrame);
  };
  const frames = "requestVideoFrameCallback" in video;
  if (frames) video.requestVideoFrameCallback(onFrame);
  video.addEventListener("seeked", () => {
    fresh = true;
  });

  const draw = (now: number): void => {
    frame = 0;
    const ready = playable();
    if (ready || stillFits()) {
      const takeFilm = ready && (fresh || !frames || shown !== "film");
      const takeStill = !ready && still !== undefined && shown !== still.currentSrc;
      const step = Math.floor(now / (1000 / GRAIN_FPS));
      if (takeFilm) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        fresh = false;
        shown = "film";
      } else if (takeStill) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, still);
        shown = still.currentSrc;
      }
      if (takeFilm || takeStill || dirty || step !== tick) {
        tick = step;
        gl.uniform1f(uniform.seed, step % 997);
        gl.uniform1f(uniform.time, now / 1000);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        dirty = false;
      }
      if (ready) video.style.visibility = "visible";
      if (!drawn) {
        drawn = true;
        onReady();
      }
    }
    if (visible) frame = requestAnimationFrame(draw);
  };

  const kick = (): void => {
    if (!disposed && !drawn && frame === 0) draw(performance.now());
  };
  still?.addEventListener("load", kick);

  const sizer = new ResizeObserver(resize);
  sizer.observe(host);

  const onscreen = new IntersectionObserver(
    ([entry]) => {
      visible = (entry?.intersectionRatio ?? 0) > 0;
      if (visible) {
        follow();
        frame ||= requestAnimationFrame(draw);
      } else {
        video.pause();
        if (video.readyState >= 1) video.currentTime = rest ?? 0;
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
    { threshold: [0, 0.001] },
  );
  onscreen.observe(host);
  near.observe(host);
  if (rest !== null) wholly.observe(host);

  const lost = (event: Event): void => {
    event.preventDefault();
    onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  resize();
  if (still?.complete === true) kick();

  return {
    pause(next) {
      paused = next;
      follow();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      sizer.disconnect();
      onscreen.disconnect();
      near.disconnect();
      wholly.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      still?.removeEventListener("load", kick);
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
      gl.deleteTexture(texture);
      gl.deleteBuffer(corners);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/** The round play and pause button over a playing film (`Le`). */
export function PlayPause({
  playing,
  onClick,
}: {
  readonly playing: boolean;
  readonly onClick: () => void;
}): ReactElement {
  return (
    <button
      className="play-pause rs-playpause"
      type="button"
      aria-label={playing ? "Pause" : "Play"}
      onClick={onClick}
    >
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" className="rs-playpause">
        {playing ? (
          <>
            <rect x="3.6" y="2.6" width="3" height="10.8" rx="1" />
            <rect x="9.4" y="2.6" width="3" height="10.8" rx="1" />
          </>
        ) : (
          <path className="play rs-playpause" d="M4.9 3.2 13 8 4.9 12.8Z" />
        )}
      </svg>
    </button>
  );
}

/** What a card needs to run a film: whether it is live, whether to show the button, and its handler. */
export interface FilmState {
  readonly live: boolean;
  readonly controls: boolean;
  readonly paused: boolean;
  readonly toggle: () => void;
}

/** What `useFilm` hands its starter: the lens pass's callbacks, whether motion is on, and when to give up. */
export interface FilmStart {
  readonly motion: boolean;
  readonly signal: AbortSignal;
  readonly onReady: () => void;
  readonly onLost: () => void;
}

/**
 * Runs `start` once the card mounts and owns the controller it resolves to. The play and pause
 * button shows once the film has drawn a frame with motion on, as Rex's does.
 */
export function useFilm(start: (input: FilmStart) => Promise<LensFilm | null>): FilmState {
  const [live, setLive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [film, setFilm] = useState<LensFilm | null>(null);

  useMountEffect(() => {
    const abort = new AbortController();
    let owned: LensFilm | null = null;

    void start({
      motion: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      signal: abort.signal,
      onReady: () => {
        if (!abort.signal.aborted) setLive(true);
      },
      onLost: () => setLive(false),
    }).then((made) => {
      if (abort.signal.aborted) {
        made?.dispose();
        return;
      }
      owned = made;
      setFilm(made);
    });

    return () => {
      abort.abort();
      owned?.dispose();
      setLive(false);
      setFilm(null);
    };
  });

  return {
    live,
    paused,
    controls: live && film !== null,
    toggle: () => {
      const next = !paused;
      setPaused(next);
      film?.pause(next);
    },
  };
}
