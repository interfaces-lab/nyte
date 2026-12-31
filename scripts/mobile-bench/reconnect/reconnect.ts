import { execFile, execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { compareTable } from "../app/compare.ts";
import type { Series } from "../app/compare.ts";
import { LINKS } from "../app/tailnet.ts";
import { grouped, returnTable } from "./report.ts";
import type { Return } from "./report.ts";

const USAGE = `Measures how soon the iPhone app's own Tailscale node reaches the Mac again after iOS froze the app.
It runs the node's real code in a process of its own, on a tailnet that exists only on this Mac.

  node reconnect.ts run <version>
  node reconnect.ts ab <before> <after>

A version is a folder with a checkout, or a commit.

  --away <seconds,...>          how long the app is frozen (10,30,120,300)
  --link <wifi,cellular,slow>   the connections to try (cellular)
  --cut <silent,reset,none>     what becomes of its connections meanwhile (silent,reset)
  --rounds <n>                  returns for each of these (6)
  --limit <ms>                  fail when a return of the last version takes longer
  --out <dir>                   where results go (/tmp/nyte-reconnect)`;

const run = promisify(execFile);
const here = import.meta.dirname;
const repository = resolve(here, "../../..");
const NODE = "apps/ios/modules/nyte-tailscale/go";
const NODE_FILES = ["node.go", "status.go"];
const BYTES_PER_PAIR = 150e6;
const APART_MS = 250;

interface Case {
  readonly version: number;
  readonly awayS: number;
  readonly link: keyof typeof LINKS;
  readonly cut: string;
}

interface Measured extends Case {
  readonly connectMs: number;
  readonly dials: number;
  readonly stallMs: number;
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      away: { type: "string", default: "10,30,120,300" },
      link: { type: "string", default: "cellular" },
      cut: { type: "string", default: "silent,reset" },
      rounds: { type: "string", default: "6" },
      limit: { type: "string" },
      out: { type: "string", default: "/tmp/nyte-reconnect" },
    },
  });
  const [command, ...versions] = positionals;
  if (versions.length !== (command === "ab" ? 2 : 1) || (command !== "ab" && command !== "run")) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  const links = new Set(values.link.split(","));
  const cases = Array.from({ length: Number(values.rounds) }).flatMap(() =>
    values.away.split(",").flatMap((away) =>
      Object.keys(LINKS)
        .filter((name): name is keyof typeof LINKS => links.has(name))
        .flatMap((link) =>
          values.cut
            .split(",")
            .flatMap((cut) =>
              versions.map((_, version): Case => ({ version, awayS: Number(away), link, cut })),
            ),
        ),
    ),
  );
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(join(out, "build-"));
  try {
    const binaries = versions.map((version, index) => build(version, join(work, String(index))));
    const measured = await measure(cases, binaries);
    writeFileSync(join(out, "reconnect.json"), JSON.stringify({ versions, measured }, null, 2));
    report(versions, measured);
    const last = measured.filter(({ version }) => version === versions.length - 1);
    const worst = Math.max(...last.map(({ connectMs }) => connectMs));
    if (values.limit !== undefined && worst > Number(values.limit)) {
      console.error(`A return took ${worst} ms, over the limit of ${values.limit} ms.`);
      process.exitCode = 1;
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function build(version: string, dir: string): string {
  mkdirSync(dir);
  for (const file of NODE_FILES) {
    const text = existsSync(join(version, NODE))
      ? execFileSync("cat", [join(version, NODE, file)])
      : execFileSync("git", ["-C", repository, "show", `${version}:${NODE}/${file}`]);
    writeFileSync(join(dir, file), text);
  }
  for (const file of ["go.mod", "go.sum", "link.go", "tailnet.go"]) {
    copyFileSync(join(here, "../app/tailnet", file), join(dir, file));
  }
  copyFileSync(join(here, "main.go"), join(dir, "main.go"));
  const binary = join(dir, "reconnect");
  execFileSync("go", ["build", "-tags=reconnect", `-o=${binary}`, "."], {
    cwd: dir,
    env: { ...process.env, GOWORK: "off" },
    stdio: "inherit",
  });

  return binary;
}

async function measure(
  cases: readonly Case[],
  binaries: readonly string[],
): Promise<readonly Measured[]> {
  const waiting = [...cases].sort((a, b) => b.awayS - a.awayS);
  const measured: Measured[] = [];
  const next = async (): Promise<void> => {
    for (let one = waiting.shift(); one !== undefined; one = waiting.shift()) {
      const { roundTripMs, kbps } = LINKS[one.link];
      const { stdout } = await run(
        binaries[one.version] ?? "",
        [`-away=${one.awayS}s`, `-cut=${one.cut}`, `-round-trip=${roundTripMs}ms`, `-kbps=${kbps}`],
        { timeout: (one.awayS + 90) * 1000 },
      );
      const said: Pick<Measured, "connectMs" | "dials" | "stallMs"> = JSON.parse(stdout);
      measured.push({ ...one, ...said });
      process.stderr.write(`\r${measured.length} of ${cases.length} returns`);
    }
  };
  const together = Math.min(cases.length, Math.floor(totalmem() / 4 / BYTES_PER_PAIR));
  await Promise.all(
    Array.from({ length: together }, async (_, index) => {
      await pause(index * APART_MS);
      await next();
    }),
  );
  process.stderr.write("\n");

  return measured;
}

function report(versions: readonly string[], measured: readonly Measured[]): void {
  const ordered = [...measured].sort((a, b) => a.awayS - b.awayS || a.link.localeCompare(b.link));
  const series = (version: number, value: "connectMs" | "stallMs"): Series => {
    const mine = ordered.filter((one) => one.version === version);

    return new Map(
      [...grouped(mine, group)].map(([name, each]) => [name, each.map((one) => one[value])]),
    );
  };
  for (const [version, name] of versions.entries()) {
    const returns = ordered
      .filter((one) => one.version === version)
      .map((one): Return => ({ group: group(one), ...one, words: [] }));
    console.log(`\n${name}\n\n${returnTable(returns)}`);
  }
  if (versions.length < 2) return;
  console.log(
    `\nTime to connect\n\n${compareTable(series(0, "connectMs"), series(1, "connectMs"))}`,
  );
  console.log(
    `\nLongest stall just after\n\n${compareTable(series(0, "stallMs"), series(1, "stallMs"))}`,
  );
}

function group({ awayS, link, cut }: Case): string {
  return `${awayS} s away, ${link}, ${cut === "none" ? "kept" : cut}`;
}

await main();
