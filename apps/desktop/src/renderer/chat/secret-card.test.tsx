// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ActivityRecord, Params } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vitest";
import { SecretCard } from "./secret-card.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const record: ActivityRecord = {
  id: "sec_1",
  app: "nyte",
  state: "blocked",
  kind: "secret",
  title: "Linear API key",
  actions: [{ id: "decline", label: "Decline" }],
};

const mounted: (() => void)[] = [];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(
  onAct: (params: Params<"activity.act">) => Promise<void>,
  asked: ActivityRecord = record,
) {
  const host = document.body.appendChild(document.createElement("div"));
  const view = createRoot(host);
  act(() => view.render(<SecretCard record={asked} onAct={onAct} />));
  mounted.push(() => {
    act(() => view.unmount());
    host.remove();
  });
  await settle();

  const input = host.querySelector<HTMLInputElement>('[data-testid="activity-text-input"]');
  const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="Show Linear API key"]');

  if (input === null || toggle === null) throw new Error("no secret field");

  return { host, input, toggle };
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function pressEnter(input: HTMLInputElement): Promise<void> {
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();
}

test("the secret stays masked until its toggle is pressed, and password managers stay out", async () => {
  const { input, toggle } = await render(async () => undefined);

  expect(input.type).toBe("password");
  expect(input.getAttribute("autocomplete")).toBe("off");
  expect(input.hasAttribute("data-1p-ignore")).toBe(true);
  expect(input.getAttribute("data-lpignore")).toBe("true");
  expect(input.hasAttribute("data-bwignore")).toBe(true);
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect(toggle.getAttribute("aria-controls")).toBe(input.id);

  await act(async () => toggle.click());

  expect(input.type).toBe("text");
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  expect(toggle.getAttribute("aria-label")).toBe("Show Linear API key");

  await act(async () => toggle.click());

  expect(input.type).toBe("password");
});

test("Enter on an empty field marks it invalid, and Enter with a value saves it and locks the field", async () => {
  const sent: Params<"activity.act">[] = [];
  const { host, input, toggle } = await render(async (params) => {
    sent.push(params);
  });

  await pressEnter(input);

  expect(sent).toEqual([]);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(host.textContent).toContain("Paste the Linear API key first.");

  await type(input, "lin_api_123");

  expect(input.getAttribute("aria-invalid")).not.toBe("true");

  await pressEnter(input);

  expect(sent).toEqual([{ id: "sec_1", text: "lin_api_123", days: 1 }]);
  expect(input.disabled).toBe(true);
  expect(toggle.disabled).toBe(true);
});

test("a page is offered only when a browser can open it", async () => {
  const web = await render(async () => undefined, {
    ...record,
    url: "https://linear.app/settings",
  });
  const other = await render(async () => undefined, { ...record, url: "localhost:3000/keys" });

  expect(web.host.textContent).toContain("Open linear.app");
  expect(other.host.querySelector("a")).toBeNull();
});
