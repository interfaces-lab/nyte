import { expect, test } from "vitest";
import { readHostStatus } from "./host-status.ts";
import type { HostProbe, HostReading } from "./host-status.ts";

const RUNNING = {
  starting: false,
  connected: true,
  engine: true,
  stale: false,
  failed: false,
} as const satisfies HostProbe;

const rows: readonly {
  readonly name: string;
  readonly probe: HostProbe;
  readonly tray: HostReading;
}[] = [
  {
    name: "the app's own build, running with its engine",
    probe: RUNNING,
    tray: { status: "running", issues: [] },
  },
  {
    name: "a server whose engine hasn't answered yet",
    probe: { ...RUNNING, engine: undefined },
    tray: { status: "running", issues: [] },
  },
  {
    name: "a server without its engine",
    probe: { ...RUNNING, engine: false },
    tray: { status: "issues", issues: ["engine"] },
  },
  {
    name: "another build that works on until it can restart, which is no trouble",
    probe: { ...RUNNING, stale: true },
    tray: { status: "running", issues: ["update-host"] },
  },
  {
    name: "a server the app is starting or replacing",
    probe: { ...RUNNING, connected: false, starting: true },
    tray: { status: "restarting", issues: [] },
  },
  {
    name: "no server",
    probe: { ...RUNNING, connected: false },
    tray: { status: "stopped", issues: [] },
  },
  {
    name: "no server, and starting it failed",
    probe: { ...RUNNING, connected: false, failed: true },
    tray: { status: "stopped", issues: ["unreachable"] },
  },
];

test.each(rows)("$name", ({ probe, tray }) => {
  expect(readHostStatus(probe)).toEqual(tray);
});
