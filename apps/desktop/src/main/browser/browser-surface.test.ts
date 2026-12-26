import assert from "node:assert/strict";
import { test } from "vitest";
import { dropHolder, leaveWindow, mayDownload, reportVisibility } from "./browser-surface.ts";
import { holderKey } from "../../shared/browser-agent.ts";
import type { BrowserHolder } from "../../shared/browser-agent.ts";

const agent: BrowserHolder = { kind: "session", session: "agent" };

const tab = (window: number): BrowserHolder => ({ kind: "tab", window });

test("a page shared by two windows' tabs stays held and shown until the window showing it lets go", () => {
  const page: Parameters<typeof reportVisibility>[0] = {
    holders: new Map(
      [agent, tab(1), tab(2)].map((holder): [string, BrowserHolder] => [holderKey(holder), holder]),
    ),
    home: undefined,
    visible: false,
  };

  assert.equal(reportVisibility(page, 2, true), "moved");
  assert.equal(reportVisibility(page, 1, true), "moved");
  assert.equal(reportVisibility(page, 2, false), "ignored");
  assert.deepEqual({ home: page.home, visible: page.visible }, { home: 1, visible: true });

  assert.equal(dropHolder(page, tab(2)), "held");
  assert.equal(leaveWindow(page, 2), "absent");
  assert.deepEqual({ home: page.home, visible: page.visible }, { home: 1, visible: true });

  assert.equal(reportVisibility(page, 1, false), "kept");
  assert.equal(page.visible, false);
  assert.equal(reportVisibility(page, 1, true), "kept");

  assert.equal(leaveWindow(page, 1), "held");
  assert.deepEqual({ home: page.home, visible: page.visible }, { home: undefined, visible: false });
  assert.equal(dropHolder(page, agent), "unheld");
});

test("a page an agent holds downloads what the person clicks, and nothing the agent sets off", () => {
  const url = "https://files.test/report.csv";
  const page = (holders: readonly BrowserHolder[]): Parameters<typeof mayDownload>[0] => ({
    holders: new Map(holders.map((holder) => [holderKey(holder), holder])),
    operations: 0,
    shared: undefined,
    agentLeftAt: 10_000,
    allowedDownload: undefined,
  });
  const agents = page([agent, tab(1)]);
  const later = { url, clicked: true, at: 60_000 };

  assert.equal(mayDownload(page([tab(1)]), { ...later, clicked: false }), true);
  assert.equal(mayDownload(page([agent]), later), false);
  assert.equal(mayDownload(agents, later), true);
  assert.equal(mayDownload(agents, { ...later, clicked: false }), false);
  assert.equal(mayDownload(agents, { ...later, at: 12_000 }), false);
  assert.equal(mayDownload({ ...agents, operations: 1 }, later), false);
  assert.equal(
    mayDownload({ ...agents, allowedDownload: url }, { ...later, clicked: false }),
    true,
  );
  assert.equal(mayDownload({ ...page([tab(1)]), shared: "t1", operations: 1 }, later), false);
});
