import { useId, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { PlayPause, createLensFilm, filmPath, useFilm } from "./film";

const STOPS: readonly (readonly [number, string])[] = [
  [0, "rgb(138 176 255)"],
  [0.12, "rgb(176 128 246)"],
  [0.24, "rgb(224 112 180)"],
  [0.4, "rgb(252 134 96)"],
  [0.87, "rgb(255 186 72)"],
  [1, "rgb(255 200 96)"],
];

function useSvgId(): string {
  return useId().replaceAll(/[^a-zA-Z0-9-]/g, "");
}

function useTicker(target: RefObject<Element | null>, step: (elapsed: number) => void): void {
  useMountEffect(() => {
    const element = target.current;
    if (element === null || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let last = 0;
    const tick = (now: number): void => {
      if (last !== 0) step(Math.min(now - last, 50));
      last = now;
      frame = requestAnimationFrame(tick);
    };
    const watch = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        frame ||= requestAnimationFrame(tick);
      } else {
        cancelAnimationFrame(frame);
        frame = 0;
        last = 0;
      }
    });
    watch.observe(element);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  });
}

const SQUARES = [0, 1, 2, 3, 4].map((index) => ({ x: 5.5 + index * 5, y: 24.5 - index * 5 }));

const STACK_LOOP = 4300 + 340 * (SQUARES.length - 1);

function StackIcon(): ReactElement {
  const id = useSvgId();
  const svg = useRef<SVGSVGElement>(null);
  const [time, setTime] = useState(0);
  useTicker(svg, (elapsed) => setTime((now) => (now + elapsed) % STACK_LOOP));

  const lift = SQUARES.map((_, index) => {
    const p = (time - 3200 - index * 340) / 1100;
    return p <= 0 || p >= 1 ? 0 : 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
  });
  const corner = lift.map((value) => 3 + (26 / 2 - 3) * value);
  const fill = lift.map((value) => {
    const p = Math.min(1, Math.max(0, (value - 0.3) / 0.4));
    return p * p * (3 - 2 * p);
  });

  return (
    <svg
      ref={svg}
      className="stack rs-icon-stack"
      viewBox="0 0 56 56"
      width="56"
      height="56"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}-nyte`} x1="0" y1="1" x2="1" y2="0">
          {STOPS.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      {SQUARES.map((square, index) => ({ square, index }))
        .toReversed()
        .map(({ square, index }) =>
          (fill[index] ?? 0) > 0 ? (
            <rect
              key={`fill-${index}`}
              className="fill rs-icon-stack"
              x={square.x}
              y={square.y}
              width="26"
              height="26"
              rx={corner[index]}
              fill={`url(#${id}-nyte)`}
              fillOpacity={fill[index]}
            />
          ) : null,
        )}
      {SQUARES.map((square, index) => (
        <rect
          key={`${square.x}`}
          className="square rs-icon-stack"
          x={square.x}
          y={square.y}
          width="26"
          height="26"
          rx={corner[index]}
        />
      ))}
    </svg>
  );
}

const TILT = (22 * Math.PI) / 180;
const TURN = (40 * Math.PI) / 180;

function orbiting(angle: number): { x: number; y: number; r: number; z: number } {
  const x0 = 15 * Math.sin(angle);
  const z0 = 15 * Math.cos(angle);
  const y1 = z0 * Math.sin(TILT);
  const z = z0 * Math.cos(TILT);
  const x = x0 * Math.cos(TURN) + y1 * Math.sin(TURN);
  const y = -x0 * Math.sin(TURN) + y1 * Math.cos(TURN);
  const scale = 160 / (160 - z);
  const round = (value: number): number => Math.round(value * 1e4) / 1e4;
  return { x: round(28 + x * scale), y: round(28 + y * scale), r: round(11.5 * scale), z };
}

function OrbitIcon(): ReactElement {
  const id = useSvgId();
  const svg = useRef<SVGSVGElement>(null);
  const [angle, setAngle] = useState(0.45);
  useTicker(svg, (elapsed) =>
    setAngle((now) => (now + (elapsed / 7000) * Math.PI * 2) % (Math.PI * 2)),
  );
  const [far, near] = [orbiting(angle), orbiting(angle + Math.PI)].toSorted((a, b) => a.z - b.z);
  if (far === undefined || near === undefined) throw new Error("Two circles orbit.");

  return (
    <svg
      ref={svg}
      className="orbit rs-icon-orbit"
      viewBox="0 0 56 56"
      width="56"
      height="56"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={`${id}-nyte`}
          gradientUnits="userSpaceOnUse"
          x1="19"
          y1="37"
          x2="37"
          y2="19"
        >
          {STOPS.map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
        <clipPath id={`${id}-far`}>
          <circle cx={far.x} cy={far.y} r={far.r} />
        </clipPath>
      </defs>
      <circle
        className="venn rs-icon-orbit"
        cx={near.x}
        cy={near.y}
        r={near.r}
        fill={`url(#${id}-nyte)`}
        clipPath={`url(#${id}-far)`}
      />
      {[far, near].map((circle) => (
        <circle
          key={circle === far ? "far" : "near"}
          className="ring rs-icon-orbit"
          cx={circle.x}
          cy={circle.y}
          r={circle.r}
        />
      ))}
    </svg>
  );
}

const SQUARE = "(width >= 56rem), (width >= 40rem) and (height >= 40rem), (width < 40rem)";

const REST = 1.7;

function MachinesFilm(): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const still = useRef<HTMLImageElement>(null);

  const film = useFilm(async (input) => {
    const card = host.current;
    const surface = canvas.current;
    if (card === null || surface === null) return null;
    return createLensFilm(surface, {
      host: card,
      board: "every-machine",
      motion: input.motion,
      onReady: input.onReady,
      onLost: input.onLost,
      square: SQUARE,
      rest: REST,
      still: still.current ?? undefined,
    });
  });

  return (
    <div ref={host} className="story-video rs-film light">
      <picture className="still rs-film">
        <source srcSet={filmPath("every-machine", "poster-square")} media={SQUARE} />{" "}
        <source srcSet={filmPath("every-machine", "poster-tall")} media="(max-aspect-ratio: 4/5)" />{" "}
        <img
          ref={still}
          src={filmPath("every-machine", "poster-wide")}
          alt="Nyte's search palette open over a chat, its highlight stepping down the recent chats, then a filter typed and cleared."
          width="2880"
          height="1800"
          loading="lazy"
          decoding="async"
          className="rs-film"
        />
      </picture>{" "}
      <canvas ref={canvas} aria-hidden="true" className={film.live ? "rs-film live" : "rs-film"} />{" "}
      {film.controls && <PlayPause playing={!film.paused} onClick={film.toggle} />}
    </div>
  );
}

/** The search palette film beside the server and remote access copy. */
export function Localhost() {
  return (
    <div className="story-row rs" id="feels-like-localhost">
      <section className="story-card rs">
        <MachinesFilm />
      </section>{" "}
      <section className="local-card rs" aria-labelledby="local-title">
        <div className="local-copy rs">
          <h2 id="local-title" className="rs">
            {"Make any machine in the world feel like "}
            <code className="rs">localhost</code>.
          </h2>{" "}
          <p className="rs">
            Your agents run on one computer, and you aren't always at it. So Nyte runs a server
            there, and every app you open talks to it.
          </p>{" "}
          <ul className="local-parts rs">
            <li className="rs">
              <span className="part-icon rs">
                <StackIcon />
              </span>{" "}
              <h3 className="rs">Server</h3>{" "}
              <p className="rs">
                A server on your computer runs the agents and keeps every chat. The Mac app, the
                iPhone app and the nyte command all connect to it, so a chat you start in one shows
                up in the other two.
              </p>
            </li>{" "}
            <li className="rs">
              <span className="part-icon rs">
                <OrbitIcon />
              </span>{" "}
              <h3 className="rs">Remote access</h3>{" "}
              <p className="rs">
                Your phone reaches the server over Tailscale, and the server answers only devices
                you paired. <code className="rs">nyte forward [host:]port</code> carries a port on
                the server&rsquo;s machine to a port on this one.
              </p>
            </li>
          </ul>
        </div>{" "}
        <p className="local-close rs">
          {
            "Nyte is open source under the MIT license. Read how to reach your server from your phone in the "
          }
          <a className="vision-pill rs" href="/docs/remote-access">
            <span className="vision-dot rs" aria-hidden="true"></span>
            docs
          </a>
          {" on remote access."}
        </p>
      </section>
    </div>
  );
}
