// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ModelsView } from "@nyte-ai/sdk/server";
import { toModelCatalog } from "@nyte-ai/sdk/view";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatModelChip } from "./chat-model-chip.tsx";
import { ManageProviders, ModelPicker } from "./picker.tsx";
import { modelSettings } from "./saved-settings.ts";
import { settle } from "../../../test/settle.ts";

const VIEW: ModelsView = {
  connected: true,
  disabled: [],
  default: {},
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [
        {
          id: "sonnet",
          name: "Claude Sonnet",
          context_window: 200_000,
          max_tokens: 16_384,
          thinking: ["off", "low", "medium", "high"],
          default_thinking: "medium",
        },
        { id: "haiku", name: "Claude Haiku", context_window: 200_000, max_tokens: 8192 },
      ],
    },
    {
      id: "openai",
      name: "OpenAI",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [
        { id: "mini", name: "Mini" },
        { id: "pro", name: "Pro" },
        {
          id: "gpt",
          name: "GPT",
          context_window: 256_000,
          max_tokens: 16_384,
          thinking: ["low", "medium", "high"],
          default_thinking: "medium",
          modes: ["fast"],
        },
      ],
    },
  ],
};

const CATALOG = toModelCatalog(VIEW);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  modelSettings.set({});
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

function render(element: ReactElement): (next: ReactElement) => void {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const update = (next: ReactElement) => {
    act(() => root.render(next));
  };
  update(element);
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  return update;
}

async function click(element: Element | null | undefined): Promise<void> {
  if (!(element instanceof HTMLElement)) throw new Error("nothing to click");
  await act(async () => element.click());
  await settle();
}

function items(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]',
    ),
  ];
}

function item(name: string): HTMLElement {
  const found = items().find((entry) => entry.textContent.trim().startsWith(name));

  if (found === undefined) throw new Error(`no menu item ${name}`);

  return found;
}

function expectOrder(...names: string[]): void {
  expect(items().map((row) => row.textContent)).toEqual(
    names.map((name) => expect.stringContaining(name)),
  );
}

function open(): boolean {
  return document.querySelector('[data-slot="menu-content"]') !== null;
}

function picker() {
  const changes: { key: string; thinking: string; modes: readonly string[] }[] = [];
  const stars: { key: string; starred: boolean }[] = [];

  render(
    <ModelPicker
      catalog={CATALOG}
      current={CATALOG.models[0]}
      thinkingLevel="high"
      modes={[]}
      onChange={(change) =>
        changes.push({
          key: change.option.key,
          thinking: change.thinkingLevel,
          modes: change.modes,
        })
      }
      onStar={(entry, starred) => stars.push({ key: entry.key, starred })}
    />,
  );

  return { changes, stars };
}

describe("ModelPicker", () => {
  it("names the model and its effort on the trigger", () => {
    picker();
    const trigger = document.querySelector("button");

    expect(trigger?.textContent).toBe("Claude Sonnet\u00A0High");
  });

  it("picks a row's model and closes when the row is pressed", async () => {
    const { changes } = picker();
    await click(document.querySelector("button"));
    await click(item("Claude Haiku"));

    expect(changes).toEqual([{ key: "anthropic/haiku", thinking: "off", modes: [] }]);
    expect(open()).toBe(false);
  });

  it("moves the chat's model just below Starred only when the picker reopens", async () => {
    const view: ModelsView = {
      ...VIEW,
      listings: [
        { model: { provider: "anthropic", id: "sonnet" }, starred: true },
        { model: { provider: "openai", id: "pro" }, starred: true },
      ],
    };
    const chip = (id: string) => (
      <ChatModelChip
        modelsView={view}
        model={{ provider: "openai", id }}
        thinking="medium"
        onSelect={() => undefined}
      />
    );
    const update = render(chip("pro"));
    const trigger = document.querySelector("button");
    await click(trigger);
    expectOrder("Claude Sonnet", "Pro", "Claude Haiku", "Mini", "GPT");

    update(chip("gpt-fast"));
    expect(item("GPT").textContent).toContain("Medium · Fast, current");
    expectOrder("Claude Sonnet", "Pro", "Claude Haiku", "Mini", "GPT");

    await click(trigger);
    expect(open()).toBe(false);
    await click(trigger);
    expectOrder("Claude Sonnet", "Pro", "GPT", "Mini", "Claude Haiku");
  });

  it("resets the current row from its reset mark and stays open", async () => {
    const { changes } = picker();
    await click(document.querySelector("button"));
    await click(item("Claude Sonnet").querySelector("[data-row-reset]"));

    expect(changes).toEqual([{ key: "anthropic/sonnet", thinking: "medium", modes: [] }]);
    expect(open()).toBe(true);
    expect(document.querySelector('[data-slot="menu-sub-content"]')).toBeNull();
  });

  it("opens a row's settings from Edit and leaves the model as it is", async () => {
    const { changes } = picker();
    await click(document.querySelector("button"));
    await click(item("GPT").querySelector("[data-row-edit]"));

    expect(changes).toEqual([]);
    expect(item("GPT").getAttribute("aria-expanded")).toBe("true");
    expect(item("Low").getAttribute("role")).toBe("menuitemradio");
    expect(item("Fast").getAttribute("role")).toBe("menuitemcheckbox");
  });

  it("keeps a row's effort and switches for when the row is picked, without closing", async () => {
    const { changes } = picker();
    await click(document.querySelector("button"));
    await click(item("GPT").querySelector("[data-row-edit]"));
    await click(item("Low"));
    await click(item("Fast"));

    expect(changes).toEqual([]);
    expect(modelSettings.get()["openai/gpt"]).toEqual({
      thinking: "low",
      fast: true,
      daybreak: false,
      ultracode: false,
    });
    expect(open()).toBe(true);

    await click(item("GPT"));
    expect(changes).toEqual([{ key: "openai/gpt", thinking: "low", modes: ["fast"] }]);
  });

  it("changes the current model's effort at once", async () => {
    const { changes } = picker();
    await click(document.querySelector("button"));
    await click(item("Claude Sonnet").querySelector("[data-row-edit]"));
    await click(item("Low"));

    expect(changes).toEqual([{ key: "anthropic/sonnet", thinking: "low", modes: [] }]);
  });

  it("keeps a row's settings open while the pointer crosses other rows", async () => {
    picker();
    await click(document.querySelector("button"));
    await click(item("GPT").querySelector("[data-row-edit]"));
    await act(async () => {
      item("Claude Sonnet").dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
    await settle();

    expect(item("GPT").getAttribute("aria-expanded")).toBe("true");
  });

  it("stars a model from its settings", async () => {
    const { stars } = picker();
    await click(document.querySelector("button"));
    await click(item("Claude Haiku").querySelector("[data-row-edit]"));
    await click(item("Star"));

    expect(stars).toEqual([{ key: "anthropic/haiku", starred: true }]);
    expect(item("Reset to Default").getAttribute("aria-disabled")).toBe("true");
  });

  it("groups models by provider and says when a search matches nothing", async () => {
    picker();
    await click(document.querySelector("button"));
    const labels = [...document.querySelectorAll('[data-slot="menu-content"] [id]')]
      .filter((node) => node.getAttribute("role") === null && node.tagName === "DIV")
      .map((node) => node.textContent);

    expect(labels).toContain("Anthropic");
    expect(labels).toContain("OpenAI");

    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search models"]');

    if (input === null) throw new Error("no search");
    await act(async () => {
      // oxlint-disable-next-line no-restricted-globals -- The prototype's setter types past React's value tracker, as a person would.
      Reflect.set(HTMLInputElement.prototype, "value", "zzz", input);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();

    expect(document.body.textContent).toContain("No models match “zzz”");
  });

  it("offers Add Provider in place of the menu when no provider has a model", async () => {
    let opened = 0;
    const empty = toModelCatalog({
      ...VIEW,
      providers: VIEW.providers.map((provider) => ({ ...provider, models: [] })),
    });

    render(
      <ManageProviders value={() => (opened += 1)}>
        <ModelPicker
          catalog={empty}
          current={undefined}
          thinkingLevel={undefined}
          modes={[]}
          onChange={() => undefined}
        />
      </ManageProviders>,
    );
    await click(document.querySelector("button"));

    expect(document.querySelector("button")?.textContent).toBe("Add Provider");
    expect(opened).toBe(1);
  });
});
