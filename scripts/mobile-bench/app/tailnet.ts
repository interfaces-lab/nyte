import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** How the phone reaches the Mac, always through a relay as on a network that blocks direct paths. */
export const LINKS = {
  wifi: { roundTripMs: 30, kbps: 50_000 },
  cellular: { roundTripMs: 100, kbps: 10_000 },
  slow: { roundTripMs: 300, kbps: 1300 },
} as const;

export type LinkName = keyof typeof LINKS;

export interface Tailnet {
  readonly control: string;
  readonly address: string;
  stop(): Promise<void>;
}

/** Starts a tailnet that exists only on this Mac, with one node in front of the server's socket. */
export async function startTailnet(dir: string, socket: string, link: LinkName): Promise<Tailnet> {
  const bin = join(dir, "tailnet");
  const { roundTripMs, kbps } = LINKS[link];
  execFileSync("go", ["build", `-o=${bin}`, "."], {
    cwd: join(import.meta.dirname, "tailnet"),
    env: { ...process.env, GOWORK: "off" },
    stdio: "inherit",
  });
  const child = spawn(
    bin,
    ["-dir", dir, "-socket", socket, "-round-trip", `${roundTripMs}ms`, "-kbps", String(kbps)],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = once(child, "exit");
  process.once("exit", () => child.kill("SIGKILL"));
  const said = await Promise.race([
    once(createInterface({ input: child.stdout }), "line"),
    exited.then(() => undefined),
  ]);
  if (said === undefined) throw new Error("The bench tailnet stopped before it was ready.");
  const { control, address }: { control: string; address: string } = JSON.parse(said[0]);

  return {
    control,
    address,
    async stop() {
      child.kill("SIGTERM");
      await exited;
    },
  };
}
