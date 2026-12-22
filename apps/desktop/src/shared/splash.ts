export const SPLASH_ATTRIBUTE = "data-splash";

export const SPLASH_CONTINUE_ATTRIBUTE = "data-splash-continue";

export const SPLASH_AFTER_MS = 160;

export const REVEAL_BACKSTOP_MS = 350;

export const SPLASH_FADE_MS = 150;

const CHASE_MS = 1600;

const SINCE_PREFIX = "nyte-splash-since=";

const VIEW_ORIGIN = 129.244;

const VIEW_SIZE = 765.513;

const MOONS = [
  {
    d: "M337.582 469.626A134.447 134.447 0 1 1 449.341 357.866A83.093 83.093 0 1 0 337.582 469.626Z",
    cx: 316.549,
    cy: 336.834,
  },
  {
    d: "M501.965 327.015A171.019 171.019 0 1 1 644.125 469.176A105.696 105.696 0 1 0 501.965 327.015Z",
    cx: 670.879,
    cy: 300.263,
  },
  {
    d: "M644.125 554.824A171.019 171.019 0 1 1 501.965 696.985A105.696 105.696 0 1 0 644.125 554.824Z",
    cx: 670.879,
    cy: 723.737,
  },
  {
    d: "M449.341 666.134A134.447 134.447 0 1 1 337.582 554.374A83.093 83.093 0 1 0 449.341 666.134Z",
    cx: 316.549,
    cy: 687.166,
  },
];

const percentOfView = (at: number): string =>
  `${(((at - VIEW_ORIGIN) / VIEW_SIZE) * 100).toFixed(3)}%`;

// WARNING: keep each moon its own HTML layer; Chromium animates SVG children on the main thread on Retina (crbug.com/449095626).
const MOON_LAYERS = MOONS.map(
  ({ cx, cy }, index) =>
    `.nyte-splash-moon:nth-child(${String(index + 1)}) { transform-origin: ${percentOfView(cx)} ${percentOfView(cy)}; --nyte-splash-lag: -${String((((MOONS.length - index) % MOONS.length) * CHASE_MS) / MOONS.length)}ms; }`,
).join("\n");

const within = (selector: string): string =>
  `html[data-splash="shown"] ${selector}, html[data-splash="leaving"] ${selector}`;

export const SPLASH_STYLE = `
:root { color-scheme: light dark; }
#nyte-splash {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  color: oklch(0.5 0 0);
  -webkit-app-region: drag;
  user-select: none;
}
.nyte-splash-mark { position: relative; width: 56px; height: 56px; opacity: 0; }
.nyte-splash-moon { position: absolute; inset: 0; }
.nyte-splash-moon svg { display: block; width: 100%; height: 100%; }
${MOON_LAYERS}
html[data-splash] #root { opacity: 0; pointer-events: none; }
html:not([data-splash]) #nyte-splash { display: none; }
${within(".nyte-splash-mark")} {
  animation: nyte-splash-in var(--nyte-duration-slow, 200ms) var(--nyte-easing-out-quint, cubic-bezier(0.16, 1, 0.3, 1));
  animation-delay: var(--nyte-splash-delay, 0ms);
  animation-fill-mode: both;
}
${within(".nyte-splash-moon")} {
  animation: nyte-splash-chase ${String(CHASE_MS)}ms linear infinite both;
  animation-delay: calc(var(--nyte-splash-phase, var(--nyte-splash-delay, 0ms)) + var(--nyte-splash-lag));
}
html[data-splash="leaving"] #nyte-splash {
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--nyte-duration-fast, 100ms) var(--nyte-easing-out, ease-out);
}
html[data-splash="leaving"] #root {
  opacity: 1;
  transition: opacity var(--nyte-duration-fast, 100ms) var(--nyte-easing-out, ease-out) var(--nyte-duration-instant, 50ms);
}
@keyframes nyte-splash-in {
  from { opacity: 0; transform: scale(0.96); }
  to { opacity: 1; transform: none; }
}
@keyframes nyte-splash-chase {
  0% { opacity: 0.28; transform: scale(0.94); }
  12% { opacity: 1; transform: none; }
  72%, 100% { opacity: 0.28; transform: scale(0.94); }
}
@keyframes nyte-splash-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@media (prefers-color-scheme: dark) { #nyte-splash { color: oklch(0.69 0 0); } }
@media (prefers-contrast: more) { #nyte-splash { color: oklch(0.3 0 0); } }
@media (prefers-contrast: more) and (prefers-color-scheme: dark) { #nyte-splash { color: oklch(0.85 0 0); } }
@media (prefers-reduced-motion: reduce) {
  ${within(".nyte-splash-mark")} { animation-name: nyte-splash-fade; }
  ${within(".nyte-splash-moon")} { animation: none; }
  html[data-splash="leaving"] #nyte-splash, html[data-splash="leaving"] #root { transition: none; }
}
html[data-splash-continue] .nyte-splash-mark { animation: none; opacity: 1; }
`;

export const SPLASH_MARKUP = `<div id="nyte-splash" aria-hidden="true"><div class="nyte-splash-mark">${MOONS.map(({ d }) => `<div class="nyte-splash-moon"><svg viewBox="${String(VIEW_ORIGIN)} ${String(VIEW_ORIGIN)} ${String(VIEW_SIZE)} ${String(VIEW_SIZE)}" fill="currentColor"><path d="${d}"/></svg></div>`).join("")}</div></div>`;

function continueScript(carry: { readonly delayMs: number } | undefined): string {
  const handOn =
    carry === undefined
      ? `
  if (carried !== null) history.replaceState(history.state, "", location.pathname + location.search);`
      : `
  const start = since || now + ${String(carry.delayMs)};
  history.replaceState(history.state, "", location.pathname + location.search + "#${SINCE_PREFIX}" + String(start));`;

  return `(() => {
  const root = document.documentElement;
  const now = Date.now();
  const carried = /#${SINCE_PREFIX}(\\d+)$/.exec(location.hash);
  let since = carried === null ? 0 : Number(carried[1]);
  if (since > 0 && now >= since && now - since < 60000) {
    root.setAttribute("${SPLASH_ATTRIBUTE}", "shown");
    root.setAttribute("${SPLASH_CONTINUE_ATTRIBUTE}", String(since));
    root.style.setProperty("--nyte-splash-phase", (since - now) + "ms");
  } else {
    since = 0;
  }${handOn}
  const shown = () => {
    if (document.visibilityState !== "visible") return;
    document.removeEventListener("visibilitychange", shown);
    if (root.getAttribute("${SPLASH_ATTRIBUTE}") === "hold") root.setAttribute("${SPLASH_ATTRIBUTE}", "shown");
  };
  document.addEventListener("visibilitychange", shown);
})();`;
}

export const SPLASH_HEAD = `<style>${SPLASH_STYLE}</style><script>${continueScript(undefined)}</script>`;

const POLL_MS = 250;

const POLL_WAIT_MS = 4000;

export function startingPage(): string {
  return `<!doctype html>
<html lang="en" data-splash="shown" style="--nyte-splash-delay: ${String(REVEAL_BACKSTOP_MS)}ms">
<head>
<meta charset="utf-8">
<title>Nyte</title>
<style>${SPLASH_STYLE}</style>
<script>${continueScript({ delayMs: REVEAL_BACKSTOP_MS })}</script>
</head>
<body style="margin: 0">
${SPLASH_MARKUP}
<script>
(() => {
  const ask = () => {
    const stop = new AbortController();
    let answered = false;
    const answer = (ok) => {
      if (answered) return;
      answered = true;
      if (ok) return location.reload();
      stop.abort();
      setTimeout(ask, ${String(POLL_MS)});
    };
    setTimeout(() => answer(false), ${String(POLL_WAIT_MS)});
    fetch(location.href, { cache: "no-store", signal: stop.signal }).then(
      (response) => answer(response.ok),
      () => answer(false),
    );
  };
  setTimeout(ask, ${String(POLL_MS)});
})();
</script>
</body>
</html>
`;
}
