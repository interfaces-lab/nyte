import { describe, expect, it } from "vitest";
import { webSocketDial } from "@nyte-ai/sdk/connect";
import type { WebSocketLike } from "@nyte-ai/sdk/connect";
import { socketPlan } from "../src/computers/tailnet-gate.ts";
import type { SocketPlan, TailnetRoute } from "../src/computers/tailnet-gate.ts";

const CONTROL = "wss://studio.tail1234.ts.net/api/control";

describe("socketPlan", () => {
  it("asks for deflated messages on the control socket through Nyte's node", () => {
    expect(socketPlan("builtIn", CONTROL, "control")).toEqual({
      via: "tailnet",
      url: `${CONTROL}?deflate=1`,
      inflates: true,
    });
  });

  it("appends to a query the SDK already added", () => {
    expect(socketPlan("builtIn", `${CONTROL}?serve=terminal`, "control").url).toBe(
      `${CONTROL}?serve=terminal&deflate=1`,
    );
    expect(socketPlan("builtIn", `${CONTROL}?patch=1&serve=a&serve=b`, "control").url).toBe(
      `${CONTROL}?patch=1&serve=a&serve=b&deflate=1`,
    );
  });

  it("never asks on a terminal's lane", () => {
    const lane = "wss://studio.tail1234.ts.net/api/data?lane=1";

    expect(socketPlan("builtIn", lane, "lane")).toEqual({
      via: "tailnet",
      url: lane,
      inflates: false,
    });
  });

  it.each<[TailnetRoute, string]>([
    ["app", CONTROL],
    ["builtIn", "ws://localhost:4800/api/control"],
    ["builtIn", "ws://127.0.0.1:4800/api/control"],
    ["builtIn", "ws://[::1]:4800/api/control"],
  ])("never asks on React Native's WebSocket (%s, %s)", (route, url) => {
    expect(socketPlan(route, url, "control")).toEqual({ via: "network", url });
  });

  it("asks once per dial, after webSocketDial's own query", () => {
    const plans: SocketPlan[] = [];
    const dial = webSocketDial(CONTROL, {
      create: (url) => {
        plans.push(socketPlan("builtIn", url, "control"));

        return idleSocket();
      },
    });

    dial();
    dial(["terminal"]);

    expect(plans.map((plan) => plan.url)).toEqual([
      `${CONTROL}?patch=1&deflate=1`,
      `${CONTROL}?serve=terminal&patch=1&deflate=1`,
    ]);
  });
});

function idleSocket(): WebSocketLike {
  return {
    readyState: 0,
    binaryType: "arraybuffer",
    send: () => undefined,
    close: () => undefined,
    addEventListener: () => undefined,
  };
}
