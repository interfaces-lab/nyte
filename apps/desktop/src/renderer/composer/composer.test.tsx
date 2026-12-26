// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, StoreItem } from "@nyte-ai/sdk/server";
import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { MotionGlobalConfig } from "motion/react";
import { Composer } from "./composer.tsx";
import { mentionFile } from "../lib/use-folder-files.ts";
import { ComposerFooterBar, WorkspaceContextBar } from "./context-bar.tsx";
import type { DraftWorktree } from "./drafts.ts";
import { ContextMeter } from "./context-meter.tsx";
import { ChatModelChip } from "../models/chat-model-chip.tsx";
import { QueuedTray } from "./queued-tray.tsx";
import type { QueuedTrayProps } from "./queued-tray.tsx";
import { settle } from "../../../test/settle.ts";

const SAMPLE_MODELS_VIEW: ModelsView = {
  connected: true,
  disabled: [],
  default: {
    model: { provider: "anthropic", id: "claude-sonnet-4-5" },
    thinking: "medium",
  },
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
          id: "claude-sonnet-4-5",
          name: "Claude Sonnet 4.5",
          context_window: 200_000,
          max_tokens: 16_384,
          thinking: ["off", "low", "medium", "high"],
          default_thinking: "medium",
        },
        {
          id: "claude-haiku-4-5",
          name: "Claude Haiku 4.5",
          context_window: 200_000,
          max_tokens: 8192,
        },
      ],
    },
    {
      id: "openai",
      name: "OpenAI",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [
        {
          id: "gpt-5",
          name: "GPT-5",
          context_window: 256_000,
          max_tokens: 16_384,
          thinking: ["low", "medium", "high"],
          default_thinking: "medium",
        },
      ],
    },
  ],
};

const EMPTY = { text: "", selectionStart: 0, selectionEnd: 0 };

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mounted: (() => void)[] = [];

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

function render(element: ReactElement): string {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(element));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host.innerHTML;
}

function makeQueuedItem(id: string, text: string): StoreItem {
  return { id, delivery: "queue", text };
}

describe("ChatModelChip", () => {
  it("formats default model name and thinking level from ModelsView", () => {
    const html = renderToStaticMarkup(
      <ChatModelChip modelsView={SAMPLE_MODELS_VIEW} model={undefined} thinking={undefined} />,
    );

    expect(html).toContain("Claude Sonnet 4.5");
    expect(html).toContain("Medium");
    expect(html).toContain('aria-description="Model: Claude Sonnet 4.5, Medium"');
  });

  it("formats explicit model and high thinking level", () => {
    const html = renderToStaticMarkup(
      <ChatModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
        thinking="high"
      />,
    );

    expect(html).toContain("Claude Sonnet 4.5");
    expect(html).toContain("High");
    expect(html).toContain('aria-description="Model: Claude Sonnet 4.5, High"');
  });

  it("omits thinking detail when thinking is off or unsupported", () => {
    const offHtml = renderToStaticMarkup(
      <ChatModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
        thinking="off"
      />,
    );
    expect(offHtml).toContain("Claude Sonnet 4.5");
    expect(offHtml).toContain('aria-description="Model: Claude Sonnet 4.5"');
    expect(offHtml).not.toContain("Off");

    const unsupportedHtml = renderToStaticMarkup(
      <ChatModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-haiku-4-5" }}
        thinking="high"
      />,
    );
    expect(unsupportedHtml).toContain("Claude Haiku 4.5");
    expect(unsupportedHtml).toContain('aria-description="Model: Claude Haiku 4.5"');
    expect(unsupportedHtml).not.toContain("High");
  });

  it("asks for a model when the chat has none and the server has no default, and while models load", () => {
    const noDefaultView: ModelsView = {
      ...SAMPLE_MODELS_VIEW,
      default: {},
    };
    const noDefaultHtml = renderToStaticMarkup(
      <ChatModelChip modelsView={noDefaultView} model={undefined} thinking={undefined} />,
    );
    expect(noDefaultHtml).toContain("Choose a model");

    const emptyHtml = renderToStaticMarkup(
      <ChatModelChip modelsView={undefined} model={undefined} thinking={undefined} />,
    );
    expect(emptyHtml).toContain("Choose a model");
  });
});

describe("Composer", () => {
  it("renders new-chat variant with default placeholder and send button", () => {
    const html = render(
      <Composer
        variant="new-chat"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(html).toContain("Ask Nyte, or type / for skills and @ for context");
    expect(html).toContain('aria-label="Add to Message"');
    expect(html).toContain('data-testid="send-button"');
    expect(html).not.toContain('data-testid="stop-button"');
  });

  it("renders follow-up idle vs running states with Stop and Send buttons", () => {
    const idleHtml = render(
      <Composer
        variant="follow-up"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(idleHtml).toContain("Add a follow-up");
    expect(idleHtml).toContain('data-testid="send-button"');
    expect(idleHtml).not.toContain('data-testid="stop-button"');

    const runningEmptyHtml = render(
      <Composer
        variant="follow-up"
        document={EMPTY}
        running
        onStop={() => undefined}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(runningEmptyHtml).toContain("Steer without stopping");
    expect(runningEmptyHtml).toContain('data-testid="stop-button"');
    expect(runningEmptyHtml).toContain('aria-label="Stop Response"');
    expect(runningEmptyHtml).not.toContain('data-testid="send-button"');

    const runningWithTextHtml = render(
      <Composer
        variant="follow-up"
        document={{ text: "Check dark mode too", selectionStart: 19, selectionEnd: 19 }}
        running
        onStop={() => undefined}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(runningWithTextHtml).toContain('data-testid="stop-button"');
    expect(runningWithTextHtml).toContain('data-testid="send-button"');
    expect(runningWithTextHtml).toContain("Check dark mode too");
  });

  it("queues on Enter while running when the chat's model can't be steered", () => {
    const provider = SAMPLE_MODELS_VIEW.providers[0];

    if (provider === undefined) throw new Error("no provider");
    const html = render(
      <Composer
        variant="follow-up"
        document={{ text: "Check dark mode too", selectionStart: 19, selectionEnd: 19 }}
        running
        modelsView={{
          ...SAMPLE_MODELS_VIEW,
          providers: [
            {
              ...provider,
              models: provider.models.map((model) =>
                model.id === "claude-haiku-4-5" ? { ...model, steer: false } : model,
              ),
            },
          ],
        }}
        model={{ provider: "anthropic", id: "claude-haiku-4-5" }}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(html).toContain("Queue (Enter) · Steer (");
    expect(html).not.toContain("Steer (Enter)");
  });

  it("renders attachments with remove actions", () => {
    const html = render(
      <Composer
        variant="follow-up"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
        attachments={[
          {
            kind: "file",
            id: "f1",
            name: "notes.md",
            upload: { path: "/up/notes.md", name: "notes.md", mime: "text/markdown", size: 4 },
          },
          {
            kind: "image",
            id: "i1",
            name: "shot.png",
            previewUrl: "data:image/png;base64,AA==",
            upload: { path: "/up/shot.png", name: "shot.png", mime: "image/png", size: 4 },
          },
        ]}
        onRemoveAttachment={() => undefined}
      />,
    );

    expect(html).toContain("notes.md");
    expect(html).toContain('alt="shot.png"');
    expect(html).toContain('aria-label="Remove notes.md"');
    expect(html).toContain('aria-label="Remove shot.png"');
  });
});

describe("Send", () => {
  function sendButton(): HTMLButtonElement {
    const button = document.querySelector<HTMLButtonElement>('[data-testid="send-button"]');

    if (button === null) throw new Error("no send button");

    return button;
  }

  it("says why it can't send yet, and stays focusable so the reason shows", () => {
    render(
      <Composer
        variant="new-chat"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(sendButton().getAttribute("aria-label")).toBe("Send Message");
    expect(sendButton().title).toBe("Write a message first");
    expect(sendButton().getAttribute("aria-disabled")).toBe("true");
    expect(sendButton().tabIndex).toBe(0);
  });

  it("waits for attachments that are still being read", () => {
    render(
      <Composer
        variant="new-chat"
        document={{ text: "Look at this", selectionStart: 12, selectionEnd: 12 }}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
        attachmentBusy
      />,
    );

    expect(sendButton().title).toBe("Wait for the attachments to finish reading");
  });

  it("keeps taking text while the server is away, and says why it can't send", () => {
    render(
      <Composer
        variant="follow-up"
        document={{ text: "Look at this", selectionStart: 12, selectionEnd: 12 }}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
        offline
      />,
    );

    expect(document.querySelector('[contenteditable="true"]')).not.toBeNull();
    expect(sendButton().title).toBe("Wait for the server to answer");
    expect(sendButton().getAttribute("aria-disabled")).toBe("true");
  });

  it("names itself and its key once it can send", () => {
    render(
      <Composer
        variant="new-chat"
        document={{ text: "Look at this", selectionStart: 12, selectionEnd: 12 }}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(sendButton().title).toBe("Send Message (Enter)");
    expect(sendButton().getAttribute("aria-disabled")).toBeNull();
  });
});

const IDLE_QUEUE: QueuedTrayProps["queue"] = {
  rows: new Map(),
  steer: () => undefined,
  steerNext: undefined,
  cancel: () => undefined,
  move: () => undefined,
};

const IDLE_TRAY = {
  queue: IDLE_QUEUE,
  onEdit: () => undefined,
  onEditBlocked: () => undefined,
  onReturn: () => undefined,
};

describe("QueuedTray", () => {
  it("renders nothing when there are no queued items", () => {
    expect(renderToStaticMarkup(<QueuedTray items={[]} enterSteers {...IDLE_TRAY} />)).toBe("");
  });

  it("says the inbox is held in place of the Enter hint, and offers Send Now in place of Steer", () => {
    const html = renderToStaticMarkup(
      <QueuedTray
        items={[
          { id: "s1", delivery: "steer", text: "Stop after 5 attempts." },
          makeQueuedItem("q1", "Then add a test."),
          makeQueuedItem("q2", "And update the changelog."),
        ]}
        held
        enterSteers
        {...IDLE_TRAY}
      />,
    );
    const steerRow = html.slice(
      html.indexOf('data-queue-row="s1"'),
      html.indexOf('data-queue-row="q1"'),
    );

    expect(html).toContain("3 queued messages");
    expect(html).toContain(" · Held until your next message");
    expect(html).not.toContain("Enter to steer");
    expect(html).not.toContain('aria-label="Steer"');
    expect(html.match(/aria-label="Send Now"/gu)).toHaveLength(3);
    expect(steerRow).toContain('aria-label="Remove Queued Message"');
    expect(steerRow).not.toContain('aria-label="Move');
    expect(html.match(/aria-label="Move (Up|Down)"/gu)).toHaveLength(2);
  });

  it("a row being sent or removed says so and hides its actions; a failed one says why and keeps them", () => {
    render(
      <QueuedTray
        items={[
          makeQueuedItem("q1", "One."),
          makeQueuedItem("q2", "Two."),
          makeQueuedItem("q3", "Three."),
        ]}
        enterSteers={false}
        {...IDLE_TRAY}
        queue={{
          ...IDLE_QUEUE,
          rows: new Map([
            ["q1", { kind: "sending" }],
            ["q2", { kind: "cancelling" }],
            ["q3", { kind: "failed", message: "Couldn't steer: offline" }],
          ]),
        }}
      />,
    );
    const row = (id: string): Element | null => document.querySelector(`[data-queue-row="${id}"]`);

    expect(row("q1")?.querySelector('[role="status"]')?.textContent).toBe("Sending…");
    expect(row("q1")?.querySelector("button")).toBeNull();
    expect(row("q2")?.querySelector('[role="status"]')?.textContent).toBe("Cancelling…");
    expect(row("q2")?.querySelector("button")).toBeNull();
    expect(row("q3")?.querySelector('[role="alert"]')?.textContent).toBe("Couldn't steer: offline");
    expect(row("q3")?.querySelector('button[aria-label="Steer"]')).not.toBeNull();
  });

  it("renders singular and plural headers, enterSteers hint, rows, and actions", () => {
    const singleHtml = renderToStaticMarkup(
      <QueuedTray
        items={[
          makeQueuedItem(
            "q1",
            "Once tests pass, also capture dark mode screenshots for the model picker popover.",
          ),
        ]}
        enterSteers
        {...IDLE_TRAY}
      />,
    );

    expect(singleHtml).toContain("1 queued message");
    expect(singleHtml).toContain(" · Enter to steer");
    expect(singleHtml).toContain(
      "Once tests pass, also capture dark mode screenshots for the model picker popover.",
    );
    expect(singleHtml).toContain('aria-label="Steer"');
    expect(singleHtml).toContain('aria-label="Remove Queued Message"');

    const pluralHtml = renderToStaticMarkup(
      <QueuedTray
        items={[makeQueuedItem("q1", "First follow-up"), makeQueuedItem("q2", "Second follow-up")]}
        enterSteers={false}
        {...IDLE_TRAY}
      />,
    );

    expect(pluralHtml).toContain("2 queued messages");
    expect(pluralHtml).not.toContain("Enter to steer");
    expect(pluralHtml).toContain("First follow-up");
    expect(pluralHtml).toContain("Second follow-up");
  });
});

describe("WorkspaceContextBar and ComposerFooterBar", () => {
  it("renders new-chat Home, and includes branch when folder is set", () => {
    const homeHtml = renderToStaticMarkup(<WorkspaceContextBar />);
    expect(homeHtml).toContain("Home");

    const repoHtml = renderToStaticMarkup(
      <WorkspaceContextBar
        folder="/Users/dev/nyte"
        workspaces={[{ path: "/Users/dev/nyte", name: "nyte", exists: true }]}
        repository={{ root: "/Users/dev/nyte", branch: "big-refactor-2" }}
      />,
    );
    expect(repoHtml).toContain("nyte");
    expect(repoHtml).toContain("big-refactor-2");
  });

  it("names each scope chip by what it sets, then its value", () => {
    render(
      <WorkspaceContextBar
        folder="/Users/dev/nyte"
        workspaces={[{ path: "/Users/dev/nyte", name: "nyte", exists: true }]}
        repository={{ root: "/Users/dev/nyte", branch: "big-refactor-2" }}
      />,
    );
    const names = [...document.querySelectorAll("button")].map((button) =>
      button.textContent.trim(),
    );

    expect(names).toEqual(["Workspace: nyte", "Branch: big-refactor-2"]);
  });

  it("renders follow-up footer bar with branch and machine menus", () => {
    const html = renderToStaticMarkup(
      <ComposerFooterBar repository={{ root: "/Users/dev/nyte", branch: "big-refactor-2" }} />,
    );

    expect(html).toContain('data-composer-footer=""');
    expect(html).toContain("big-refactor-2");
    expect(html).toContain("This Computer");
    expect(html).not.toContain("data-context-meter");
  });

  it("shows how full the model's context is", () => {
    const html = renderToStaticMarkup(
      <ComposerFooterBar repository={undefined} context={{ tokens: 150_000, window: 200_000 }} />,
    );

    expect(html).toContain("75% used");
    expect(html).toContain("150K / 200K");
  });

  it("warns once the context is 80% full", () => {
    const calm = renderToStaticMarkup(
      <ContextMeter context={{ tokens: 158_000, window: 200_000 }} />,
    );
    const full = renderToStaticMarkup(
      <ContextMeter context={{ tokens: 160_000, window: 200_000 }} />,
    );

    expect(calm).toContain("79% used");
    expect(full).toContain("80% used");
    expect(full.match(/class="[^"]*"/u)?.[0]).not.toBe(calm.match(/class="[^"]*"/u)?.[0]);
  });
});

async function click(element: Element | null | undefined): Promise<void> {
  if (!(element instanceof HTMLElement)) throw new Error("nothing to click");
  await act(async () => element.click());
  await settle();
}

function menuItem(name: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
    item.textContent.trim().startsWith(name),
  );
}

function serverConnection(name: string): {
  readonly calls: { readonly method: string; readonly params: unknown }[];
  readonly connection: Connection;
} {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const stub = {
    state: {
      get: () => ({ kind: "open", server: { name }, fit: "fits" }),
      subscribe: () => () => undefined,
    },
    call: (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "git.refs") {
        return Promise.resolve({
          branch: "big-refactor-2",
          branches: [
            { name: "big-refactor-2", commit: "a" },
            { name: "main", commit: "b" },
          ],
          remotes: [],
        });
      }
      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the connection state and the calls the context bar makes.
  return { calls, connection: stub as unknown as Connection };
}

describe("Branch and host menus", () => {
  it("names the host after the computer the server runs on", () => {
    const { connection } = serverConnection("Studio");
    const html = renderToStaticMarkup(
      <ComposerFooterBar connection={connection} repository={undefined} />,
    );

    expect(html).toContain("Studio");
    expect(html).not.toContain("This Computer");
  });

  it("lists the local branches when opened and switches to the one picked", async () => {
    MotionGlobalConfig.skipAnimations = true;
    const { calls, connection } = serverConnection("Studio");
    render(
      <ComposerFooterBar
        connection={connection}
        repository={{ root: "/Users/dev/nyte", branch: "big-refactor-2" }}
      />,
    );

    await click(document.querySelector("[data-composer-footer] button"));
    const radios = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];

    expect(radios.map((radio) => radio.textContent.trim())).toEqual(["big-refactor-2", "main"]);
    expect(menuItem("New Branch")).toBeDefined();
    expect(menuItem("Copy Branch Name")).toBeDefined();

    await click(radios[1]);

    expect(calls).toContainEqual({
      method: "git.checkout",
      params: { folder: "/Users/dev/nyte", branch: "main" },
    });
  });

  it("in worktree mode, picks the branch the worktree starts from without switching the folder", async () => {
    MotionGlobalConfig.skipAnimations = true;
    const { calls, connection } = serverConnection("Studio");
    const chosen: (DraftWorktree | undefined)[] = [];
    function Bar(): ReactElement {
      const [worktree, setWorktree] = useState<DraftWorktree | undefined>();

      return (
        <WorkspaceContextBar
          connection={connection}
          folder="/Users/dev/nyte"
          repository={{ root: "/Users/dev/nyte", branch: "big-refactor-2" }}
          worktree={{
            worktree,
            onChange: (next) => {
              chosen.push(next);
              setWorktree(next);
            },
          }}
        />
      );
    }
    render(<Bar />);
    const branchChip = (): HTMLElement | undefined =>
      [...document.querySelectorAll<HTMLElement>("button")].find((button) =>
        /Branch:|New worktree:/u.test(button.textContent),
      );

    await click(branchChip());
    await click(document.querySelector('[role="menuitemcheckbox"]'));

    expect(chosen).toEqual([{}]);
    expect(branchChip()?.textContent).toContain("Worktree from big-refactor-2");
    expect(menuItem("New Branch")).toBeUndefined();

    const radios = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    await click(radios.find((radio) => radio.textContent.trim() === "main"));

    expect(chosen).toEqual([{}, { from: "main" }]);
    expect(calls.map((call) => call.method)).not.toContain("git.checkout");
  });
});

describe("Pasting", () => {
  function paste(text: string): void {
    const editor = document.querySelector<HTMLElement>('[contenteditable="true"]');

    if (editor === null) throw new Error("no composer editor");
    const data = new DataTransfer();
    data.setData("text/plain", text);
    act(() => {
      editor.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
  }

  it("shows a long paste as a chip, and the same paste again as its text", () => {
    const body = Array.from({ length: 12 }, (_, at) => `line ${String(at + 1)}`).join("\n");
    const documents: string[] = [];
    render(
      <Composer
        variant="new-chat"
        document={EMPTY}
        onDocumentChange={(next) => documents.push(next.text)}
        onSubmit={() => undefined}
      />,
    );
    const chips = () => document.querySelectorAll('[data-composer-chip="clipboard"]').length;

    paste(`${body}\n`);
    expect(chips()).toBe(1);

    paste(body);
    expect(chips()).toBe(0);
    expect(documents.at(-1)).toBe(`${body} `);

    paste("short");
    expect(documents.at(-1)).toBe(`${body} short`);
  });
});

describe("Mention suggestions", () => {
  it("keeps the status out of the listbox, so only options sit in it", async () => {
    MotionGlobalConfig.skipAnimations = true;
    render(
      <Composer
        variant="new-chat"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    await click(document.querySelector('button[aria-label="Add to Message"]'));
    await click(menuItem("Mention Context"));

    const listbox = document.querySelector('[role="listbox"]');
    const status = document.querySelector('[role="status"]');

    expect(listbox?.getAttribute("aria-label")).toBe("Mention files and context");
    expect(status?.textContent).toBe("No context found");
    expect(listbox?.contains(status ?? null)).toBe(false);
    expect([...(listbox?.children ?? [])].every((child) => child.role === "option")).toBe(true);
  });

  it("lets Enter send a message whose last word matches nothing, and picks when something matches", async () => {
    MotionGlobalConfig.skipAnimations = true;
    const sent: string[] = [];
    const deliveries: string[] = [];

    function Field(): ReactElement {
      const [document, setDocument] = useState(EMPTY);

      return (
        <Composer
          variant="follow-up"
          document={document}
          onDocumentChange={setDocument}
          onSubmit={(payload) => {
            sent.push(payload.text);
            deliveries.push(payload.delivery);
            setDocument(EMPTY);
          }}
          suggestionCatalog={{
            status: "ready",
            data: {
              commands: [{ name: "compact", description: "Summarize the chat.", owner: "" }],
              skills: [],
            },
          }}
          mentionFiles={{
            status: "ready",
            data: [mentionFile("/Users/dev/nyte", { path: "README.md", kind: "file" })],
          }}
        />
      );
    }
    render(<Field />);
    const field = document.querySelector<HTMLElement>('[contenteditable="true"]');
    if (field === null) throw new Error("no field");
    const write = async (value: string): Promise<void> => {
      await act(async () => {
        const paragraph = field.querySelector("p");
        if (paragraph === null) throw new Error("no paragraph");
        paragraph.textContent = value;
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      await settle();
    };
    const enter = async (metaKey = false): Promise<void> => {
      await act(async () => {
        field.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", metaKey, bubbles: true, cancelable: true }),
        );
      });
      await settle();
    };

    for (const message of ["look in /usr/local", "ask @bob"]) {
      await write(message);
      expect(document.querySelector('[role="listbox"]')).not.toBeNull();
      await enter();
      expect(sent.at(-1)).toBe(message);
    }
    await write("check /tmp/build.log");
    await enter(true);
    expect(sent.at(-1)).toBe("check /tmp/build.log");
    expect(deliveries).toEqual(["steer", "steer", "queue"]);

    await write("read @READ");
    await enter();
    expect(sent).toHaveLength(3);
  });

  it("previews a file's path, and a skill only when its row cuts the description", async () => {
    MotionGlobalConfig.skipAnimations = true;
    render(
      <Composer
        variant="new-chat"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
        folder="/Users/dev/nyte"
        suggestionCatalog={{
          status: "ready",
          data: {
            commands: [],
            skills: [
              {
                name: "compact",
                description: "Summarize the chat.",
                scope: "user",
                path: "/Users/dev/.agents/skills/compact/SKILL.md",
              },
            ],
          },
        }}
        mentionFiles={{
          status: "ready",
          data: [mentionFile("/Users/dev/nyte", { path: "README.md", kind: "file" })],
        }}
      />,
    );
    const hover = async (label: string): Promise<void> => {
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((row) =>
        row.textContent.includes(label),
      );
      if (option === undefined) throw new Error(`no ${label} option`);
      await act(async () =>
        option.dispatchEvent(new PointerEvent("pointermove", { bubbles: true })),
      );
      await settle();
    };

    await click(document.querySelector('button[aria-label="Add to Message"]'));
    await click(menuItem("Commands and Skills"));
    await hover("compact");

    expect(document.querySelector('[aria-label^="Details for"]')).toBeNull();

    await click(document.querySelector('button[aria-label="Add to Message"]'));
    await click(menuItem("Mention Context"));
    await hover("README.md");

    expect(document.querySelector('[aria-label="Details for README.md"]')).not.toBeNull();
  });
});

describe("Model rows", () => {
  it("offer Reset to Default as a menu item in the row's submenu", async () => {
    MotionGlobalConfig.skipAnimations = true;
    render(
      <ChatModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
        thinking="high"
        onSelect={() => undefined}
      />,
    );
    await click(document.querySelector("button"));
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent.includes("Claude Sonnet 4.5"),
    );

    if (row === undefined) throw new Error("no Claude Sonnet 4.5 row");
    expect(row.getAttribute("aria-haspopup")).toBe("menu");
    await act(async () => {
      row.focus();
      row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    await settle();

    const reset = menuItem("Reset to Default");

    expect(reset).toBeDefined();
    expect(reset?.getAttribute("aria-disabled")).not.toBe("true");
  });
});
