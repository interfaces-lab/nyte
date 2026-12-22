import type { Connection } from "@nyte-ai/sdk/connect";
import { useState } from "react";
import type { ReactElement } from "react";
import { App } from "../src/renderer/app.tsx";
import { FIXTURE_FILES, REPO_ROOT, scenarioFixture } from "./fixtures.ts";
import type { ScenarioFixture } from "./fixtures.ts";
import type { ScenarioId } from "./scenarios.ts";

function singleSnapshotStream<T>(snapshot: T, signal?: AbortSignal): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      let sent = false;
      return {
        next(): Promise<IteratorResult<T>> {
          if (signal?.aborted === true) {
            return Promise.resolve({ value: undefined, done: true });
          }
          if (!sent) {
            sent = true;
            return Promise.resolve({ value: snapshot, done: false });
          }
          return new Promise<IteratorResult<T>>((resolve) => {
            signal?.addEventListener("abort", () => resolve({ value: undefined, done: true }));
          });
        },
        return(): Promise<IteratorResult<T>> {
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };
}

function neverStream(signal?: AbortSignal): AsyncIterable<never> {
  return {
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<IteratorResult<never>> {
          if (signal?.aborted === true) {
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise<IteratorResult<never>>((resolve) => {
            signal?.addEventListener("abort", () => resolve({ value: undefined, done: true }));
          });
        },
        return(): Promise<IteratorResult<never>> {
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };
}

const OPEN_STATE = {
  kind: "open",
  server: { id: "local", name: "This Mac", version: "0.4.0", schema: "" },
  fit: "fits",
} as const;

function fixtureDesk(fixture: ScenarioFixture) {
  const content =
    fixture.initialChatId === undefined
      ? { kind: "draft", draft: "tab-initial", started_at: 0 }
      : { kind: "chat", chat: fixture.initialChatId };

  return {
    desks: [
      {
        id: "desk_main",
        label: "Main",
        revision: 1,
        tabs: [
          {
            id: "tab-initial",
            preview: fixture.initialTabPreview,
            layout: { root: { kind: "pane", id: "tab-initial", content } },
          },
        ],
        benches: [],
      },
    ],
  };
}

function createFixtureConnection(fixture: ScenarioFixture): Connection {
  let revision = 1;

  const stub = {
    state: {
      get: () => OPEN_STATE,
      subscribe: () => () => undefined,
    },
    call: async (method: string) =>
      method === "commands.list"
        ? { commands: [] }
        : method === "chats.list"
          ? { chats: [] }
          : method === "usage.list"
            ? { entries: [] }
            : method === "work.list"
              ? fixture.work
              : method === "desks.change"
                ? { revision: (revision += 1) }
                : {},
    supports: () => true,
    watch(method: string, _params: unknown, options?: { signal?: AbortSignal }) {
      switch (method) {
        case "chats.watch":
          return singleSnapshotStream(fixture.chats, options?.signal);
        case "desks.watch":
          return singleSnapshotStream(fixtureDesk(fixture), options?.signal);
        case "turns.watch":
          return singleSnapshotStream(fixture.turns, options?.signal);
        case "work.watch":
          return singleSnapshotStream(fixture.work, options?.signal);
        case "activity.watch":
          return singleSnapshotStream(fixture.activity, options?.signal);
        case "models.watch":
          return singleSnapshotStream(fixture.models, options?.signal);
        case "workspaces.watch":
          return singleSnapshotStream(fixture.workspaces, options?.signal);
        case "catalog.watch":
          return singleSnapshotStream(fixture.catalog, options?.signal);
        case "git.watch":
          return singleSnapshotStream(fixture.git, options?.signal);
        case "settings.watch":
          return singleSnapshotStream({ settings: [] }, options?.signal);
        case "mcp.watch":
          return singleSnapshotStream({ servers: [] }, options?.signal);
        case "canvas.watch":
          return singleSnapshotStream({ canvases: [] }, options?.signal);
        case "files.watch":
          return singleSnapshotStream(
            { cursor: "0", root: REPO_ROOT, files: FIXTURE_FILES },
            options?.signal,
          );
        default:
          return neverStream(options?.signal);
      }
    },
    close: () => undefined,
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Deterministic fixture Connection for parity capture.
  return stub as unknown as Connection;
}

export function PortedScenarioRoot({ scenario }: { readonly scenario: ScenarioId }): ReactElement {
  const fixture = scenarioFixture(scenario);
  const [connection] = useState(() => createFixtureConnection(fixture));

  return (
    <App
      connection={connection}
      sharedDesk
      initialSidebarOpen={fixture.initialSidebarOpen}
      initialSearchOpen={fixture.initialSearchOpen}
    />
  );
}
