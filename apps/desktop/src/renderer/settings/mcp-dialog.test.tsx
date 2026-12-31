// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { settle } from "../../../test/settle.ts";
import { McpServerDialog } from "./mcp-dialog.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
});

const connection: Pick<Connection, "call"> = { call: () => new Promise(() => undefined) };

function variableInputs(): HTMLInputElement[] {
  return [
    ...document.querySelectorAll<HTMLInputElement>(
      'input[aria-label^="Variable "][aria-label$=" value"]',
    ),
  ];
}

test("removing a variable from the middle leaves the others, their text and the caret where they were", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  mounted.push(() => act(() => root.unmount()));
  act(() =>
    root.render(
      <McpServerDialog
        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the dialog only calls `call`, and only on Save
        connection={connection as Connection}
        servers={[]}
        editing={{
          name: "postgres",
          command: "postgres-mcp",
          env: { FIRST: "one", MIDDLE: "two", LAST: "three" },
          state: "connected",
          tools: [],
        }}
        onClose={() => undefined}
      />,
    ),
  );
  const [first, , last] = variableInputs();

  if (first === undefined || last === undefined) throw new Error("no variable inputs");
  last.focus();
  act(() =>
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Remove variable MIDDLE"]')
      ?.click(),
  );

  const [kept, moved] = variableInputs();

  expect([kept?.value, moved?.value]).toEqual(["one", "three"]);
  expect(kept).toBe(first);
  expect(moved).toBe(last);
  expect(document.activeElement).toBe(last);
});

async function press(label: string): Promise<void> {
  const button = [...document.querySelectorAll("button")].findLast(
    (node) => node.textContent === label,
  );

  if (button === undefined) throw new Error(`There is no ${label} button`);
  await act(async () => button.click());
  await settle();
}

test("Sign Out forgets the sign-in, and a removal that fails says so in its question", async () => {
  const calls: string[] = [];
  const stub: Pick<Connection, "call" | "supports"> = {
    supports: () => true,
    call: (method) => {
      calls.push(method);

      return method === "mcp.remove"
        ? Promise.reject(new Error("The server is away."))
        : new Promise(() => undefined);
    },
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  mounted.push(() => act(() => root.unmount()));
  act(() =>
    root.render(
      <McpServerDialog
        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the dialog only calls `call` and `supports`
        connection={stub as Connection}
        servers={[]}
        editing={{
          name: "linear",
          url: "https://mcp.linear.app/mcp",
          state: "connected",
          tools: [],
          signed_in: true,
        }}
        onClose={() => undefined}
      />,
    ),
  );

  await press("Remove…");
  await press("Remove");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "The server is away.",
  );

  await press("Sign Out");
  expect(calls).toEqual(["mcp.remove", "mcp.logout"]);
});
