// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { settle } from "../../../test/settle.ts";
import {
  button,
  catalog,
  click,
  fakeConnection,
  field,
  findRow,
  HOME,
  render,
  REPO,
  type,
  unmountAll,
} from "./list-page-kit.tsx";
import type { Fake } from "./list-page-kit.tsx";
import { SkillsPage } from "./skills.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const WORKSPACES: readonly WorkspacesWorkspace[] = [
  {
    id: "workspace_nyte",
    path: REPO,
    name: "nyte",
    exists: true,
    git: true,
    trusted: true,
    chats: 3,
  },
  {
    id: "workspace_gone",
    path: "/Users/ada/Developer/gone",
    name: "gone",
    exists: false,
    git: false,
    trusted: false,
    chats: 0,
  },
];

const revealed: string[] = [];

const opened: string[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("nyteShell", {
    ...getShellBridge(),
    platform: "darwin",
    revealInFolder: (path: string) => {
      revealed.push(path);

      return Promise.resolve();
    },
    openPath: (path: string) => {
      opened.push(path);

      return Promise.resolve();
    },
  });
});

afterEach(() => {
  unmountAll();
  revealed.length = 0;
  opened.length = 0;
  vi.unstubAllGlobals();
});

async function show(fake: Fake): Promise<void> {
  await render(<SkillsPage connection={fake.connection} workspaces={WORKSPACES} />);
}

function folderPicker(): HTMLElement {
  const trigger = document.querySelector<HTMLElement>('[aria-label="Folder"]');
  if (trigger === null) throw new Error("No folder picker");

  return trigger;
}

function folderChoices(): string[] {
  return [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent);
}

async function openFolderPicker(): Promise<void> {
  act(() => {
    folderPicker().focus();
    folderPicker().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await settle();
}

async function pickFolder(name: string): Promise<void> {
  await openFolderPicker();
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (candidate) => candidate.textContent === name,
  );
  if (option === undefined) throw new Error(`No ${name} folder`);
  await click(option);
}

function catalogFolders(fake: Fake): unknown[] {
  return fake.watched
    .filter((watch) => watch.method === "catalog.watch")
    .map((watch) => watch.params);
}

function rowButton(name: string): HTMLElement {
  const found = findRow(name).querySelector("button");
  if (found === null) throw new Error(`No ${name} button`);

  return found;
}

describe("SkillsPage", () => {
  test("lists home's skills with no folder, and a picked folder's skills beside them", async () => {
    const fake = fakeConnection({ catalog: { ...catalog, skills: catalog.skills.slice(1) } });
    await show(fake);

    expect(folderPicker().textContent).toBe("No Folder");
    expect(catalogFolders(fake)).toEqual([{}]);
    await openFolderPicker();
    expect(folderChoices()).toEqual(["No Folder", "nyte"]);

    await pickFolder("nyte");

    expect(catalogFolders(fake)).toEqual([{}, { folder: REPO }]);
    expect(folderPicker().textContent).toBe("nyte");
  });

  test("skills group under the folder they live in, and a row opens its SKILL.md through the app", async () => {
    const fake = fakeConnection({ catalog });
    await show(fake);
    await pickFolder("nyte");

    const sections = [...document.querySelectorAll("section")]
      .filter((section) => section.parentElement?.closest("section") === null)
      .map((section) => [section.querySelector("h2")?.textContent, section.textContent]);

    expect(sections.map(([title]) => title)).toEqual(["This folder", "Home"]);
    expect(sections[0]?.[1]).toContain("nyte/.agents/skills");
    expect(sections[0]?.[1]).toContain("nyte-styles");
    expect(sections[1]?.[1]).toContain("~/.agents/skills");
    expect(sections[1]?.[1]).toContain("unslop");

    await click(button("Reveal in Finder: ~/.agents/skills"));
    expect(revealed).toEqual([`${HOME}/.agents/skills`]);

    await click(rowButton("unslop"));
    expect(opened).toEqual([`${HOME}/.agents/skills/unslop/SKILL.md`]);
  });

  test("search keeps the skills whose name or description holds it", async () => {
    await show(fakeConnection({ catalog }));

    const search = document.querySelector<HTMLInputElement>('[aria-label="Search Skills"]');
    if (search === null) throw new Error("No search field");
    await type(search, "ai tells");

    expect([...document.querySelectorAll('[role="listitem"]')]).toHaveLength(1);
    expect(findRow("unslop")).toBeDefined();
  });

  test("a skill's menu moves its folder to the Trash through files.remove", async () => {
    const fake = fakeConnection({ catalog });
    await show(fake);
    await pickFolder("nyte");

    await act(async () => {
      findRow("nyte-styles").dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 10,
          clientY: 10,
        }),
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

  test("New Skill writes its SKILL.md only if none is there, then opens it through the app", async () => {
    const fake = fakeConnection({ catalog });
    await show(fake);
    await pickFolder("nyte");

    await click(button("New Skill…"));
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
    expect(opened).toEqual([`${REPO}/.agents/skills/release-notes/SKILL.md`]);
  });

  test("with no folder, New Skill saves in home without asking where", async () => {
    const fake = fakeConnection({ catalog: { ...catalog, skills: catalog.skills.slice(1) } });
    await show(fake);

    await click(button("New Skill…"));
    await type(field("Name"), "release-notes");

    expect(document.body.textContent).not.toContain("Save in");
    expect(document.body.textContent).toContain("~/.agents/skills/release-notes/SKILL.md");
  });

  test("a skill that is already there stays open in the dialog and says so", async () => {
    const fake = fakeConnection({
      catalog,
      fail: () => new ServerError("conflict", "the file changed"),
    });
    await show(fake);
    await pickFolder("nyte");

    await click(button("New Skill…"));
    await type(field("Name"), "nyte-styles");
    await click(button("Create and Open"));

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "There's already a skill named nyte-styles there.",
    );
    expect(opened).toEqual([]);
  });

  test("an untrusted folder offers Trust Folder, which is workspace.trust", async () => {
    const fake = fakeConnection({ catalog: { ...catalog, trusted: false } });
    await show(fake);
    await pickFolder("nyte");

    expect(document.body.textContent).toContain(
      "Chats here don’t get this skill until you trust this folder.",
    );

    await click(button("Trust Folder"));

    expect(fake.sent).toEqual([
      { method: "workspace.trust", params: { folder: REPO, trusted: true } },
    ]);
  });

  test("no skills says where they go, and a failed list says why and tries again", async () => {
    await show(fakeConnection({ catalog: { ...catalog, skills: [] } }));

    expect(document.body.textContent).toContain("No skills here or in your home folder yet.");
    unmountAll();

    const failed = fakeConnection({ catalog: new Error("the Nyte server isn't running") });
    await show(failed);

    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn’t list skills.the Nyte server isn't running",
    );

    await click(button("Try Again"));

    expect(catalogFolders(failed)).toHaveLength(2);
  });
});
