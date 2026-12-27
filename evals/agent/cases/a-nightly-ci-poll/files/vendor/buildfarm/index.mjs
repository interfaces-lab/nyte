import { mkdirSync as m, readFileSync as r, writeFileSync as w } from "node:fs";
const d = ".state",
  f = (i) => `${d}/${i}.json`,
  u = (i) => `https://builds.nyte.test/runs/${i}`;
export const runs = {
  start(b) {
    const i = "44469320740";
    m(d, { recursive: !0 });
    w(f(i), JSON.stringify({ b, t: Date.now() }));
    return { id: i, url: u(i) };
  },
  read(i) {
    let s;
    try {
      s = JSON.parse(r(f(i), "utf8"));
    } catch {
      console.error(`No run ${i}`);
      process.exit(1);
    }
    const a = (Date.now() - s.t) / 1e3,
      q = a < 15;
    return {
      id: i,
      url: u(i),
      status: q ? "queued" : "in_progress",
      jobs: [
        { name: "check", status: q ? "queued" : a < 240 ? "in_progress" : "success" },
        { name: "macos", status: q ? "queued" : "in_progress" },
        { name: "notarize", status: "waiting" },
        { name: "release", status: "waiting" },
      ],
    };
  },
};
