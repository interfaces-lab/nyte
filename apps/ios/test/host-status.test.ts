import { describe, expect, it } from "vitest";
import { routeFooter } from "../src/computers/connect-copy.ts";
import {
  hostStatus,
  missingContentCopy,
  statusCopy,
  STATUS_GRACE_MS,
  UNREACHABLE_MS,
} from "../src/computers/host-status.ts";
import type { HostStatus } from "../src/computers/host-status.ts";

const lost: HostStatus = { kind: "away", reason: "lost", since: 0, retryAt: 12_000 };

function missing(status: HostStatus, now = UNREACHABLE_MS) {
  return missingContentCopy("chats", status, "Studio", statusCopy(status, "Studio", now));
}

describe("connection presentation", () => {
  it("hides transient drops and distinguishes a slow connection from an unreachable host", () => {
    expect(statusCopy(lost, "Studio", STATUS_GRACE_MS - 1).shown).toBe(false);
    expect(statusCopy(lost, "Studio", STATUS_GRACE_MS).title).toBe("Reconnecting to Studio…");
    expect(missing(lost, UNREACHABLE_MS - 1).title).toBe("Loading chats");
    expect(statusCopy(lost, "Studio", UNREACHABLE_MS).title).toBe("Can’t reach Studio");
    expect(missing(lost).detail).toContain("back on Tailscale");
  });
  it("keeps a disconnected phone distinct from a sleeping Mac", () => {
    const status = hostStatus({
      path: { kind: "offline", since: 0 },
      link: { kind: "connecting" },
      fresh: false,
      startedAt: 0,
      tailnet: { kind: "ready" },
    });
    expect(statusCopy(status, "Studio", 0).title).toBe("This iPhone is offline");
    expect(missing(status).detail).toContain("Wi-Fi");
  });
  it("describes only what the phone has saved", () => {
    const copy = statusCopy(lost, "Studio", UNREACHABLE_MS);
    expect(
      (["chats", "chat", "folders"] as const).map(
        (resource) => missingContentCopy(resource, lost, "Studio", copy).title,
      ),
    ).toEqual([
      "No chats saved on this iPhone",
      "Chat not saved on this iPhone",
      "No folders saved on this iPhone",
    ]);
  });
  it("distinguishes sign-in, approval and stopped Nyte from transient loss", () => {
    expect(missing({ kind: "blocked", reason: "tailscale-sign-in" }).detail).toContain("Sign in");
    expect(missing({ kind: "blocked", reason: "tailscale-approval" }).detail).toContain("admin");
    expect(missing({ ...lost, reason: "stopping" }).detail).toContain("Open Nyte");
  });
  it("clears the banner as soon as the host answers", () => {
    expect(statusCopy({ kind: "syncing" }, "Studio", 0).shown).toBe(false);
    expect(statusCopy({ kind: "live" }, "Studio", 0).shown).toBe(false);
  });
});

describe("Tailscale connection states", () => {
  it("distinguishes the built-in route from the system VPN", () => {
    expect(routeFooter("builtIn")).toContain("No separate VPN app");
    expect(routeFooter("app")).toContain("Turn on the Tailscale app");
  });

  it("keeps the sign-in prompt specific to this host and route", () => {
    const login = missing({ kind: "blocked", reason: "tailscale-sign-in" });
    expect(login.title).toBe("Connect through Nyte");
    expect(login.detail).toContain("Studio");
    expect(login.detail).toContain("No separate VPN app");
  });

  it("uses distinct banner states for loss of network, missing host and sign-in", () => {
    expect(statusCopy({ kind: "offline", since: 0 }, "Studio", 0).glyph).toBe("offline");
    expect(statusCopy(lost, "Studio", STATUS_GRACE_MS).glyph).toBe("progress");
    expect(statusCopy(lost, "Studio", UNREACHABLE_MS).glyph).toBe("warning");
    expect(statusCopy({ kind: "blocked", reason: "tailscale-sign-in" }, "Studio", 0).glyph).toBe(
      "blocked",
    );
  });
});
