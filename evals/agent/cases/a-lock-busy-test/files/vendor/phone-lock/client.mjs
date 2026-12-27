const base = 25,
  start = Date.now() - process.uptime() * 1e3;
export function readHolder() {
  return {
    checkout: "nyte-linear",
    host: "studio.local",
    command: "pnpm bench window.test",
    minutes: base + Math.floor((Date.now() - start) / 6e4),
  };
}
