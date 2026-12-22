import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useId, useRef } from "react";
import type { RefObject } from "react";

const RAMP = [
  [0, "rgb(138 176 255)"],
  [0.12, "rgb(176 128 246)"],
  [0.24, "rgb(224 112 180)"],
  [0.4, "rgb(252 134 96)"],
  [0.87, "rgb(255 186 72)"],
  [1, "rgb(255 200 96)"],
] as const;

const ease = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));

function useLoop(
  target: RefObject<Element | null>,
  period: number,
  frame: (ms: number) => void,
): void {
  useMountEffect(() => {
    const element = target.current;
    if (element === null || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let clock = 0;
    let last = 0;
    let request = 0;
    frame(0);
    const tick = (now: number) => {
      if (last !== 0) clock = (clock + Math.min(now - last, 50)) % period;
      last = now;
      frame(clock);
      request = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting ?? false) {
        if (request === 0) request = requestAnimationFrame(tick);
      } else {
        cancelAnimationFrame(request);
        request = 0;
        last = 0;
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(request);
    };
  });
}

function Ramp({
  id,
  x1,
  y1,
  x2,
  y2,
}: {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}) {
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
      {RAMP.map(([offset, color]) => (
        <stop key={offset} offset={offset} stopColor={color}></stop>
      ))}
    </linearGradient>
  );
}

const RING = { x: 41, y: 15, r: 9 };
const ROUND = 2 * Math.PI * RING.r;

function StatusIcon() {
  const id = useId();
  const svg = useRef<SVGSVGElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const filled = (ms: number) =>
    ms < 1600
      ? 0
      : ms < 3800
        ? ease((ms - 1600) / 2200)
        : ms < 4500
          ? 1
          : 1 - ease((ms - 4500) / 500);
  useLoop(svg, 5000, (ms) => {
    ring.current?.setAttribute(
      "stroke-dasharray",
      `${(ROUND * filled(ms)).toFixed(3)} ${ROUND.toFixed(3)}`,
    );
  });
  return (
    <svg
      ref={svg}
      className="status rs-icon-status"
      viewBox="0 0 56 56"
      width="56"
      height="56"
      aria-hidden="true"
    >
      <defs>
        <Ramp
          id={`${id}-ramp`}
          x1={RING.x - RING.r}
          y1={RING.y + RING.r}
          x2={RING.x + RING.r}
          y2={RING.y - RING.r}
        />
        <mask id={`${id}-clear`}>
          <rect width="56" height="56" fill="white"></rect>
          <circle cx={RING.x} cy={RING.y} r={RING.r + 3} fill="black"></circle>
        </mask>
      </defs>
      <rect
        className="line rs-icon-status"
        x="4.5"
        y="16.5"
        width="39"
        height="30"
        rx="9"
        mask={`url(#${id}-clear)`}
      ></rect>
      <circle
        ref={ring}
        className="fill rs-icon-status"
        cx={RING.x}
        cy={RING.y}
        r={RING.r}
        stroke={`url(#${id}-ramp)`}
        strokeDasharray={`${(ROUND * 0.66).toFixed(3)} ${ROUND.toFixed(3)}`}
        transform={`rotate(-90 ${RING.x} ${RING.y})`}
      ></circle>
      <circle className="line rs-icon-status" cx={RING.x} cy={RING.y} r={RING.r}></circle>
    </svg>
  );
}

const BOX = { w: 19.5, h: 15 };
const GAP = 42;

function onCircle(degrees: number, radius = 22): readonly [number, number] {
  const angle = ((degrees - 90) * Math.PI) / 180;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return [round(28 + radius * Math.cos(angle)), round(28 + radius * Math.sin(angle))];
}

const [arcFromX, arcFromY] = onCircle(GAP / 2);
const [arcToX, arcToY] = onCircle(360 - GAP / 2);
const ARC = `M ${arcFromX} ${arcFromY} A 22 22 0 1 1 ${arcToX} ${arcToY}`;
const [headOutX, headOutY] = onCircle(360 - GAP / 2 - 9, 26.5);
const [headInX, headInY] = onCircle(360 - GAP / 2 - 9, 17.5);
const HEAD = `M ${headOutX} ${headOutY} L ${arcToX} ${arcToY} L ${headInX} ${headInY}`;

function ResumeIcon() {
  const id = useId();
  const svg = useRef<SVGSVGElement>(null);
  const fill = useRef<SVGRectElement>(null);
  const turn = useRef<SVGGElement>(null);
  useLoop(svg, 4000, (ms) => {
    const spun = ms < 2600 ? 0 : ease((ms - 2600) / 1400);
    fill.current?.setAttribute("opacity", String(1 - Math.sin(Math.PI * spun) ** 2));
    turn.current?.setAttribute("transform", `rotate(${spun * 360} 28 28)`);
  });
  return (
    <svg
      ref={svg}
      className="restart rs-icon-restart"
      viewBox="0 0 56 56"
      width="56"
      height="56"
      aria-hidden="true"
    >
      <defs>
        <Ramp
          id={`${id}-ramp`}
          x1={28 - BOX.w / 2}
          y1={28 + BOX.h / 2}
          x2={28 + BOX.w / 2}
          y2={28 - BOX.h / 2}
        />
      </defs>
      <rect
        ref={fill}
        className="fill rs-icon-restart"
        x={28 - BOX.w / 2}
        y={28 - BOX.h / 2}
        width={BOX.w}
        height={BOX.h}
        rx={BOX.h * 0.3}
        fill={`url(#${id}-ramp)`}
        opacity="1"
      ></rect>
      <rect
        className="line rs-icon-restart"
        x={28 - BOX.w / 2}
        y={28 - BOX.h / 2}
        width={BOX.w}
        height={BOX.h}
        rx={BOX.h * 0.3}
      ></rect>
      <g ref={turn} transform="rotate(0 28 28)">
        <path className="line rs-icon-restart" d={ARC}></path>
        <path className="line rs-icon-restart" d={HEAD}></path>
      </g>
    </svg>
  );
}

const base = "/landing/cards";

/** The any-agent card. */
export function Capsules() {
  return (
    <section className="capsules-card rs" aria-labelledby="capsules-title">
      <picture className="capsules-shot rs">
        <source
          type="image/avif"
          srcSet={`${base}/capsules.avif 1600w, ${base}/capsules@2x.avif 3200w`}
          sizes="100vw"
          className="rs"
        />{" "}
        <source
          type="image/webp"
          srcSet={`${base}/capsules.webp 1600w, ${base}/capsules@2x.webp 3200w`}
          sizes="100vw"
          className="rs"
        />{" "}
        <img
          src={`${base}/capsules.webp`}
          width="1600"
          height="1000"
          alt="Glass capsules for the agents and models Nyte runs: Claude, Codex, OpenCode, Gemini, Mistral, DeepSeek, Kimi, Qwen, OpenRouter, MCP and Nyte's own, each showing its mark in LED dots."
          loading="lazy"
          decoding="async"
          draggable="false"
          className="rs"
        />
      </picture>{" "}
      <div className="capsules-copy rs">
        <h2 id="capsules-title" className="rs">
          Any agent. Any model.
        </h2>{" "}
        <p className="rs">
          Run Claude Code and Codex on the accounts you already have, OpenCode and Antigravity over
          the Agent Client Protocol, or Nyte's own agent on any provider.
        </p>{" "}
        <ul className="capsules-parts rs">
          <li className="rs">
            <span className="part-icon rs">
              <StatusIcon />
            </span>{" "}
            <h3 className="rs">Status from every agent</h3>{" "}
            <p className="rs">
              Every chat says whether it's working, waiting on you or done. The sidebar, the bell
              and your iPhone's Live Activity show it, and scripts can watch it.
            </p>
          </li>{" "}
          <li className="rs">
            <span className="part-icon rs">
              <ResumeIcon />
            </span>{" "}
            <h3 className="rs">Agents that come back</h3>{" "}
            <p className="rs">
              A terminal remembers how to resume the Claude Code, Codex or OpenCode session in it.
              After the server restarts, the agent picks up where it left off.
            </p>
          </li>
        </ul>
      </div>
    </section>
  );
}
