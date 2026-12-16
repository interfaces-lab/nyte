// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPView, ResourcesCatalog } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ShellBridge } from "../../shared/bridge-contract.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { workbench } from "../workbench/store.ts";
import { CustomizeSurface } from "./customize.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const HOME = "/Users/ada";
const REPO = "/Users/ada/Developer/nyte";

const github: ExtensionsMCPView = {
  name: "github",
  url: "https://api.githubcopilot.com/mcp/",
  state: "connected",
  tools: Array.from({ length: 38 }, (_, index) => `tool_${String(index)}`),
};

const postgres: ExtensionsMCPView = {
  name: "postgres",
  command: "postgres-mcp",
  args: ["--dsn", "postgresql://localhost/nyte"],
  env: { PGUSER: "nyte" },
  state: "failed",
  error: "spawn postgres-mcp ENOENT",
  tools: [],
};

const sentry: ExtensionsMCPView = {
  name: "sentry",
  command: "npx",
  args: ["-y", "@sentry/mcp-server"],
  disabled: true,
  state: "off",
  tools: [],
};

const catalog: ResourcesCatalog = {
  home: HOME,
  trusted: true,
  context_files: [],
  skills: [
    {
      name: "nyte-styles",
      description: "StyleX tokens, cascade layers and materials",
      scope: "project",
      path: `${REPO}/.agents/skills/nyte-styles/SKILL.md`,
    },
    {
      name: "unslop",
      description: "Cut AI tells from any writing",
      scope: "user",
      path: `${HOME}/.agents/skills/unslop/SKILL.md`,
    },
  ],
};

interface Sent {
  readonly method: string;
  readonly params: unknown;
}

const revealed: string[] = [];

const mounted: (() => void)[] = [];

const bridge: Partial<ShellBridge> = {
  platform: "darwin",
  revealInFolder: (path: string) => {
    revealed.push(path);

    return Promise.resolve();
  },
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(window, { nyteShell: bridge });
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
  revealed.length = 0;
  delete window.nyteShell;
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function fakeConnection(feeds: {
  readonly servers?: readonly ExtensionsMCPView[];
  readonly catalog?: ResourcesCatalog | Error;
  readonly fail?: (method: string) => Error | undefined;
}): { readonly sent: Sent[]; readonly watched: string[]; readonly connection: Connection } {
  const sent: Sent[] = [];
  const watched: string[] = [];
  const stub = {
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    async *watch(
      method: string,
      params: { readonly folder?: string },
      options: { readonly signal: AbortSignal },
    ) {
      if (method === "files.watch") {
        yield { cursor: "0", root: params.folder };

        return;
      }
      watched.push(method);
      const snapshot =
        method === "mcp.watch"
          ? { servers: feeds.servers ?? [] }
          : method === "catalog.watch"
            ? feeds.catalog
            : undefined;

      if (snapshot instanceof Error) throw snapshot;

      if (snapshot !== undefined) yield snapshot;
      await new Promise((resolve) => options.signal.addEventListener("abort", resolve));
    },
    call: (method: string, params: { readonly folder?: string }) => {
      sent.push({ method, params });
      const failure = feeds.fail?.(method);

      return failure === undefined ? Promise.resolve({}) : Promise.reject(failure);
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the watches and calls Customize makes.
  return { sent, watched, connection: stub as unknown as Connection };
}

async function render(
  connection: Connection,
  section: "mcp" | "skills",
  folder: string | null = REPO,
): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <CustomizeSurface
        connection={connection}
        section={section}
        folder={folder ?? undefined}
        onSection={() => undefined}
        onClose={() => undefined}
      />,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();
}

function button(label: string, within: ParentNode = document): HTMLButtonElement {
  const found = [...within.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`No ${label} button`);

  return found;
}

function field(label: string): HTMLInputElement | HTMLTextAreaElement {
  const target = [...document.querySelectorAll("label")].find(
    (candidate) => candidate.textContent === label,
  )?.htmlFor;
  const found = target === undefined ? null : document.getElementById(target);

  if (!(found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement)) {
    throw new Error(`No ${label} field`);
  }

  return found;
}

async function type(into: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  const prototype =
    into instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;

  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(into, value);
    into.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(target: HTMLElement): Promise<void> {
  await act(async () => target.click());
  await settle();
}

function openedFile(view: string): string | undefined {
  const state = workbench.getView(view);
  const active = state.tabs.find((tab) => tab.id === state.active);

  return state.expanded && active?.kind === "file" ? active.path : undefined;
}

function findRow(name: string): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('[role="listitem"]')].find((candidate) =>
    candidate.textContent?.startsWith(name),
  );
  if (row === undefined) throw new Error(`No ${name} row`);

  return row;
}

test("each server row shows how it runs, and only problems get words", async () => {
  const fake = fakeConnection({ servers: [github, postgres, sentry], catalog });
  await render(fake.connection, "mcp");

  expect(findRow("github").textContent).toContain("https://api.githubcopilot.com/mcp/");
  expect(findRow("github").textContent).toContain("38 tools");
  expect(findRow("sentry").textContent).toContain("npx -y @sentry/mcp-server");
  expect(findRow("sentry").textContent).toContain("Off");
  expect(findRow("postgres").textContent).toContain("Couldn’t start: spawn postgres-mcp ENOENT");

  await click(button("Reconnect postgres", findRow("postgres")));

  expect(fake.sent).toContainEqual({ method: "mcp.reconnect", params: { name: "postgres" } });
});

test("Add Server sends the new server to mcp.add, its command split into arguments", async () => {
  const fake = fakeConnection({ servers: [github], catalog });
  await render(fake.connection, "mcp");

  await click(button("Add Server"));
  expect(document.body.textContent).toContain("Add Server");

  await type(field("Name"), "github");
  expect(
    button("Add Server", document.querySelector('[role="dialog"]') ?? document).hasAttribute(
      "data-disabled",
    ),
  ).toBe(true);

  await type(field("Name"), "sentry");
  await type(field("Command"), "npx -y @sentry/mcp-server");
  await click(button("Add Variable"));
  await type(document.querySelector<HTMLInputElement>('[aria-label="Variable 1 name"]')!, "TOKEN");
  await type(document.querySelector<HTMLInputElement>('[aria-label="Variable 1 value"]')!, "t");
  await click(button("Add Server", document.querySelector('[role="dialog"]') ?? document));

  expect(fake.sent).toEqual([
    {
      method: "mcp.add",
      params: {
        name: "sentry",
        command: "npx",
        args: ["-y", "@sentry/mcp-server"],
        env: { TOKEN: "t" },
      },
    },
  ]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test("Edit opens the same dialog filled in, and Save replaces the server through mcp.add", async () => {
  const fake = fakeConnection({ servers: [github, postgres], catalog });
  await render(fake.connection, "mcp");

  await click(button("Edit postgres", findRow("postgres")));

  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Edit postgres");
  expect(field("Command").value).toBe("postgres-mcp --dsn postgresql://localhost/nyte");

  await type(field("Command"), "uvx postgres-mcp --dsn postgresql://localhost/nyte");
  await click(button("Save"));

  expect(fake.sent).toEqual([
    {
      method: "mcp.add",
      params: {
        name: "postgres",
        command: "uvx",
        args: ["postgres-mcp", "--dsn", "postgresql://localhost/nyte"],
        env: { PGUSER: "nyte" },
      },
    },
  ]);
});

test("Remove asks first, then removes the server through mcp.remove", async () => {
  const fake = fakeConnection({ servers: [github], catalog });
  await render(fake.connection, "mcp");

  await click(button("Edit github", findRow("github")));
  await click(button("Remove…"));

  expect(document.body.textContent).toContain("Remove github?");
  expect(fake.sent).toEqual([]);

  await click(button("Remove"));

  expect(fake.sent).toEqual([{ method: "mcp.remove", params: { name: "github" } }]);
});

test("skills group under the folder they live in, and a row opens its SKILL.md in the Editor", async () => {
  const fake = fakeConnection({ catalog });
  await render(fake.connection, "skills");

  const sections = [...document.querySelectorAll("section")].map((section) => [
    section.querySelector("h2")?.textContent,
    section.textContent,
  ]);

  expect(sections.map(([title]) => title)).toEqual(["This folder", "Home"]);
  expect(sections[0]?.[1]).toContain("nyte/.agents/skills");
  expect(sections[0]?.[1]).toContain("nyte-styles");
  expect(sections[1]?.[1]).toContain("~/.agents/skills");
  expect(sections[1]?.[1]).toContain("unslop");

  await click(button("Reveal in Finder: ~/.agents/skills"));
  expect(revealed).toEqual([`${HOME}/.agents/skills`]);

  const unslop = findRow("unslop").querySelector("button");
  if (unslop === null) throw new Error("No unslop button");
  await click(unslop);

  expect(openedFile(REPO)).toBe(`${HOME}/.agents/skills/unslop/SKILL.md`);
});

test("without a folder, a home skill opens in a workbench on its skills folder", async () => {
  const fake = fakeConnection({ catalog: { ...catalog, skills: catalog.skills.slice(1) } });
  await render(fake.connection, "skills", null);

  const unslop = findRow("unslop").querySelector("button");
  if (unslop === null) throw new Error("No unslop button");
  await click(unslop);

  expect(openedFile(`${HOME}/.agents/skills`)).toBe(`${HOME}/.agents/skills/unslop/SKILL.md`);
});

test("a skill's menu moves its folder to the Trash through files.remove", async () => {
  const fake = fakeConnection({ catalog });
  await render(fake.connection, "skills");

  await act(async () => {
    findRow("nyte-styles").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
  });
  await settle();

  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (candidate) => candidate.textContent === "Move to Trash…",
  );
  if (!(item instanceof HTMLElement)) throw new Error("No Move to Trash item");
  await click(item);
  await click(button("Move to Trash"));

  expect(fake.sent).toEqual([
    {
      method: "files.remove",
      params: { folder: `${REPO}/.agents/skills`, paths: ["nyte-styles"] },
    },
  ]);
});

test("New Skill writes its SKILL.md only if none is there, then opens it", async () => {
  const fake = fakeConnection({ catalog });
  await render(fake.connection, "skills");

  await click(button("New Skill"));
  await type(field("Name"), "release-notes");
  await type(field("When to use it"), "Write release notes from the commits since the last tag.");

  expect(document.body.textContent).toContain("nyte/.agents/skills/release-notes/SKILL.md");

  await click(button("Home"));
  expect(document.body.textContent).toContain("~/.agents/skills/release-notes/SKILL.md");
  await click(button("This Folder"));
  await click(button("Create and Open"));

  expect(fake.sent).toEqual([
    {
      method: "files.write",
      params: {
        folder: REPO,
        path: ".agents/skills/release-notes/SKILL.md",
        text: '---\nname: release-notes\ndescription: "Write release notes from the commits since the last tag."\n---\n\n# release-notes\n\n',
        expect: "absent",
      },
    },
  ]);
  expect(openedFile(REPO)).toBe(`${REPO}/.agents/skills/release-notes/SKILL.md`);
});

test("a skill that is already there stays open in the dialog and says so", async () => {
  const fake = fakeConnection({
    catalog,
    fail: () => new ServerError("conflict", "the file changed"),
  });
  await render(fake.connection, "skills");

  await click(button("New Skill"));
  await type(field("Name"), "nyte-styles");
  await click(button("Create and Open"));

  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "There's already a skill named nyte-styles there.",
  );
  expect(openedFile(REPO)).not.toBe(`${REPO}/.agents/skills/nyte-styles/SKILL.md`);
});

test("an untrusted folder offers Trust Folder, which is workspace.trust", async () => {
  const fake = fakeConnection({ catalog: { ...catalog, trusted: false } });
  await render(fake.connection, "skills");

  expect(document.body.textContent).toContain(
    "Chats here don’t get this skill until you trust this folder.",
  );

  await click(button("Trust Folder"));

  expect(fake.sent).toEqual([
    { method: "workspace.trust", params: { folder: REPO, trusted: true } },
  ]);
});

test("no skills says where they go, and a failed list says why and tries again", async () => {
  const empty = fakeConnection({ catalog: { ...catalog, skills: [] } });
  await render(empty.connection, "skills");

  expect(document.body.textContent).toContain("No skills here or in your home folder yet.");
  for (const unmount of mounted.splice(0)) unmount();

  const failed = fakeConnection({ catalog: new Error("the Nyte server isn't running") });
  await render(failed.connection, "skills");

  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn’t list skills.the Nyte server isn't running",
  );

  await click(button("Try Again"));

  expect(failed.watched.filter((method) => method === "catalog.watch")).toHaveLength(2);
});
