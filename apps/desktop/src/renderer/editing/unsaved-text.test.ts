// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ShellAsideText } from "../../shared/bridge-contract.ts";
import { ServerError } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createDocumentSession } from "./document-session.ts";
import type { DocumentState } from "./document-session.ts";
import { FakeDocument, fakeLink, idle } from "./fake-documents.ts";
import { keepUnsavedText } from "./kept-text.ts";

const FILE = "first\none\nlast\n";
const TYPED = "first\none\nadded\nlast\n";
const WRITTEN = "FIRST\none\nlast\n";
const REWRITTEN = "first\nagent\nlast\n";

const stops: (() => void)[] = [];
const links = new Set<ReturnType<typeof fakeLink>>();
const locks = {
  request: (_name: string, work: () => Promise<void>): Promise<void> => work(),
};

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(toast, "add");
});

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  for (const link of links) link.connect(new FakeDocument("", "after"));
  links.clear();
  await idle();
  vi.restoreAllMocks();
});

function open(link: ReturnType<typeof fakeLink>) {
  links.add(link);
  const moved: string[] = [];
  const states: DocumentState[] = [];
  const session = createDocumentSession({
    connection: link.connection,
    folder: "/repo",
    path: "a.ts",
    editor: () => undefined,
    onReady: () => undefined,
    onError: () => undefined,
    onState: (state) => states.push(state),
    onMoved: (path) => moved.push(path),
  });
  const stop = session.start();

  stops.push(stop);

  return { session, stop, moved, states };
}

const told = (): number => vi.mocked(toast.add).mock.calls.length;

const times = (text: string, line: string): number =>
  text.split("\n").filter((each) => each === line).length;

function advance(document: FakeDocument, version: string): void {
  if (version === "below") document.version = 1;
  if (version === "equal") document.version = 2;
  if (version === "above") document.version = 9;
}

const SERVERS = ["the same", "a new", "an older, the same", "an older, new"] as const;
const VERSIONS = ["below", "equal", "above"] as const;
const FILES = [
  ["as it was", FILE],
  ["changed elsewhere", WRITTEN],
  ["changed where the user typed", REWRITTEN],
] as const;
const TYPING = ["nothing more", "in the line above", "in the added line"] as const;
const WAYS = ["reconnects", "reloads"] as const;

const typedOn = (more: (typeof TYPING)[number]): string => {
  if (more === "in the line above") return "first\none more\nadded\nlast\n";

  return more === "in the added line" ? "first\none\nadded more\nlast\n" : TYPED;
};

const CASES = SERVERS.flatMap((server) =>
  (server.endsWith("the same") ? (["its own"] as const) : VERSIONS).flatMap((version) =>
    FILES.flatMap(([file, contents]) =>
      TYPING.flatMap((more) => WAYS.map((way) => ({ server, version, file, contents, more, way }))),
    ),
  ),
);

test.each(CASES)(
  "unsaved text is there once: $server server, version $version, file $file, typed $more, window $way",
  async ({ server, version, contents, more, way }) => {
    const older = server.startsWith("an older");
    const same = server.endsWith("the same");
    const before = new FakeDocument(FILE, older ? undefined : "monday", !older);
    const link = fakeLink(before);
    const { session, stop } = open(link);

    keepUnsavedText(link.connection, { locks });
    await idle();
    session.edit(TYPED);
    await idle();
    expect(before.text).toBe(TYPED);

    link.drop();
    const after = same ? before : new FakeDocument(contents, older ? undefined : "tuesday", !older);

    if (same) after.written(contents);
    else advance(after, version);
    const mine = typedOn(more);

    if (more !== "nothing more") session.edit(mine);
    let shown = session;

    if (way === "reloads") {
      window.dispatchEvent(new Event("pagehide"));
      stop();
      await idle();
      const next = fakeLink(after);

      keepUnsavedText(next.connection, { locks });
      shown = open(next).session;
    } else link.connect(after);
    await idle();

    const lines = (text: string): readonly string[] =>
      text.split("\n").filter((line) => !FILE.split("\n").includes(line));

    for (const line of lines(mine)) expect.soft(times(after.text, line)).toBe(1);
    expect.soft(shown.text()).toBe(after.text);
    expect.soft(shown.unsaved()).toBe(true);
    if (contents === FILE) {
      expect.soft(after.text).toBe(mine);
      expect.soft(after.conflict).toBe(false);
    } else if (!after.conflict) {
      for (const line of lines(contents)) expect.soft(times(after.text, line)).toBe(1);
    }
    const clash = after.text.includes("agent\n") && after.text.includes("one more\n");

    expect.soft(told()).toBe(clash ? 1 : 0);
    expect(localStorage).toHaveLength(0);
  },
);

const MEANWHILE = {
  nothing: () => undefined,
  saved: (document: FakeDocument) => document.saved(),
  discarded: (document: FakeDocument) => document.discarded(),
  moved: (document: FakeDocument) => document.movesTo("b.ts"),
  "gone on with": (document: FakeDocument) => document.typedElsewhere(`${document.text}theirs\n`),
} as const;

const TAKEN = (["stays", "stops and starts"] as const).flatMap((server) =>
  (["nothing", "saved", "discarded", "moved", "gone on with"] as const).flatMap((meanwhile) =>
    TYPING.flatMap((more) => WAYS.map((way) => ({ server, meanwhile, more, way }))),
  ),
);

test.each(TAKEN)(
  "text the server took is the server's: the server $server, the text is $meanwhile, typed $more, window $way",
  async ({ server, meanwhile, more, way }) => {
    const before = new FakeDocument(FILE, "monday");
    const link = fakeLink(before);
    const { session, stop } = open(link);

    keepUnsavedText(link.connection, { locks });
    await idle();
    session.edit(TYPED);
    await idle();
    link.drop();
    const after = server === "stays" ? before : before.restarted("tuesday");

    MEANWHILE[meanwhile](after);
    const taken = after.text;
    const mine = typedOn(more);

    if (more !== "nothing more") session.edit(mine);
    if (way === "reloads") {
      window.dispatchEvent(new Event("pagehide"));
      stop();
      await idle();
      const next = fakeLink(after);

      keepUnsavedText(next.connection, { locks });
      open(next);
    } else link.connect(after);
    await idle();

    let expected = mine;

    if (more === "nothing more") expected = taken;
    else if (meanwhile === "gone on with") expected = `${mine}theirs\n`;
    else if (meanwhile === "discarded" && more === "in the line above") {
      expected = "first\none more\nlast\n";
    }
    expect.soft(after.text).toBe(expected);
    expect.soft(after.conflict).toBe(false);
    expect.soft(told()).toBe(meanwhile === "discarded" && more === "in the added line" ? 1 : 0);
    expect(localStorage).toHaveLength(0);
  },
);

test("a line deleted here and rewritten on disk while the server was away is a conflict", async () => {
  const document = new FakeDocument("first\nold\nlast\n", "monday");
  const link = fakeLink(document);
  const { session, states } = open(link);

  await idle();
  link.drop();
  session.edit("first\nlast\n");
  document.written("first\nnew\nlast\n");
  link.connect(document);
  await idle();
  expect(session.text()).toBe("first\nlast\n");
  expect(session.unsaved()).toBe(true);
  expect(states.at(-1)?.conflict).toBe(true);
});

test.each(["kept", "lost"] as const)(
  "two windows that both typed on while a server went that %s its text have each line once",
  async (texts) => {
    const before = new FakeDocument(FILE, "monday");
    const link = fakeLink(before);
    const [left, right] = [open(link), open(link)];

    await idle();
    left.session.edit(TYPED);
    await idle();
    expect(right.session.text()).toBe(TYPED);
    link.drop();
    left.session.edit(TYPED.replace("one", "ONE"));
    right.session.edit(TYPED.replace("added", "added\nbelow"));
    const after =
      texts === "kept" ? before.restarted("tuesday") : new FakeDocument(FILE, "tuesday");

    link.connect(after);
    await idle();
    expect(after.text).toBe("first\nONE\nadded\nbelow\nlast\n");
    expect(told()).toBe(0);
    for (const { session } of [left, right]) expect(session.text()).toBe(after.text);
  },
);

const REPLACED = "first\none\nother words\nlast\n";

const AFTER_A_CRASH = (["the one that typed", "the other"] as const).flatMap((first) =>
  (["nothing", "saved", "discarded", "gone on with"] as const).flatMap((meanwhile) =>
    WAYS.map((way) => ({ first, meanwhile, way })),
  ),
);

test.each(AFTER_A_CRASH)(
  "a line that one window replaced while the server crashed isn't given again by another: $first is back first, the text is $meanwhile, windows $way",
  async ({ first, meanwhile, way }) => {
    const before = new FakeDocument(FILE, "monday");
    const typing = fakeLink(before);
    const other = fakeLink(before);
    const windows = [open(typing), open(other)] as const;

    if (way === "reloads") keepUnsavedText(typing.connection, { locks });
    await idle();
    windows[0].session.edit(TYPED);
    await idle();
    typing.drop();
    other.drop();
    windows[0].session.edit(REPLACED);
    if (way === "reloads") {
      window.dispatchEvent(new Event("pagehide"));
      for (const { stop } of windows) stop();
    }
    const kept = Object.keys(localStorage).map(
      (key) => [key, localStorage.getItem(key) ?? ""] as const,
    );

    localStorage.clear();
    const after = new FakeDocument(FILE, "tuesday");
    const back = async (index: 0 | 1): Promise<void> => {
      if (way === "reconnects") [typing, other][index]?.connect(after);
      else {
        const next = fakeLink(after);

        links.add(next);
        for (const [key, text] of kept) {
          if (text.includes("other words") === (index === 0)) {
            localStorage.setItem(key, text);
          }
        }
        expect(localStorage).toHaveLength(1);
        keepUnsavedText(next.connection, { locks });
      }
      await idle();
    };

    await back(first === "the other" ? 1 : 0);
    if (first === "the one that typed") MEANWHILE[meanwhile](after);
    const taken = after.text;

    await back(first === "the other" ? 0 : 1);
    expect(after.text).toBe(first === "the other" ? REPLACED : taken);
    expect(after.conflict).toBe(false);
    expect(told()).toBe(0);
  },
);

test.each([
  ["the other window went on in this one's line", TYPED.replace("added", "added more"), 1],
  ["the other window added a line of its own", TYPED.replace("last", "last\ntheirs"), 0],
  ["both changed one line", "first\none\ntheirs\nlast\n", 1],
])("two windows give their text to a new server: %s", async (_name, theirs, messages) => {
  const link = fakeLink(new FakeDocument(FILE, "monday"));
  const { session } = open(link);

  await idle();
  session.edit(TYPED);
  await idle();
  link.drop();
  const after = new FakeDocument(FILE, "tuesday");

  after.typedElsewhere(theirs);
  link.connect(after);
  await idle();

  for (const line of [...theirs.split("\n"), ...(messages === 0 ? [] : ["added"])]) {
    if (line !== "") expect.soft(times(after.text, line)).toBe(1);
  }
  expect.soft(session.text()).toBe(after.text);
  expect(told()).toBe(messages);
});

test("a change the server took is made once though its answer was lost, whoever wrote meanwhile", async () => {
  for (const meanwhile of [undefined, "first\none\nadded\nlast\ntheirs\n"]) {
    const document = new FakeDocument(FILE, "monday");
    const link = fakeLink(document);
    const { session } = open(link);

    await idle();
    link.loseNextAnswer();
    session.edit(TYPED);
    session.edit("first\none more\nadded\nlast\n");
    await idle();
    if (meanwhile !== undefined) document.typedElsewhere(meanwhile);
    link.connect(document);
    await idle();

    expect(times(document.text, "added")).toBe(1);
    expect(times(document.text, "one more")).toBe(1);
    expect(times(document.text, "theirs")).toBe(meanwhile === undefined ? 0 : 1);
    expect(session.text()).toBe(document.text);
  }
});

test.each([
  ["while the link is up", "typed", "up"],
  ["while it is away, and the stream is back first", "clean", "away"],
  ["while it is away, and an edit is sent first", "typed", "away"],
])(
  "a file that moved %s takes along what is typed, and its tab goes once",
  async (_name, when, link) => {
    const document = new FakeDocument(FILE, "monday");
    const server = fakeLink(document);
    const { session, moved } = open(server);

    await idle();
    session.edit(TYPED);
    await idle();
    if (link === "away") server.drop();
    document.movesTo("b.ts");
    if (when === "typed") session.edit(typedOn("in the line above"));
    if (link === "away") server.connect(document);
    await idle();
    session.edit(typedOn("in the line above"));
    await idle();

    expect(document.text).toBe(typedOn("in the line above"));
    expect(session.unsaved()).toBe(true);
    expect(moved).toEqual(["b.ts"]);
  },
);

test.each(WAYS.flatMap((way) => [true, false].map((taken) => ({ way, taken }))))(
  "text stays with its file when another file took the name: the window $way, the server had it: $taken",
  async ({ way, taken }) => {
    const document = new FakeDocument(FILE, "monday");
    const link = fakeLink(document);

    document.id = "first";
    const { session, moved, stop } = open(link);

    keepUnsavedText(link.connection, { locks });
    await idle();
    if (taken) session.edit(TYPED);
    await idle();
    link.drop();
    session.edit(typedOn("in the line above"));
    document.movesTo("b.ts");
    const another = new FakeDocument("another\n", "monday");

    another.id = "second";
    if (way === "reconnects") link.connect(another, document);
    else {
      window.dispatchEvent(new Event("pagehide"));
      stop();
      const next = fakeLink(another);

      links.add(next);
      next.connect(another, document);
      keepUnsavedText(next.connection, { locks });
    }
    await idle();
    expect(document.text).toBe(typedOn("in the line above"));
    expect(another.text).toBe("another\n");
    if (way === "reconnects") {
      expect(session.text()).toBe(document.text);
      expect(moved).toEqual(["b.ts"]);
    }
  },
);

test.each(WAYS)("text whose id a server lost in a crash is given by its path: %s", async (way) => {
  const before = new FakeDocument(FILE, "monday");
  const link = fakeLink(before);

  before.id = "first";
  const { session, stop } = open(link);

  keepUnsavedText(link.connection, { locks });
  await idle();
  session.edit(TYPED);
  await idle();
  link.drop();
  const after = new FakeDocument(FILE, "tuesday");

  after.id = "second";
  if (way === "reconnects") link.connect(after);
  else {
    window.dispatchEvent(new Event("pagehide"));
    stop();
    const next = fakeLink(after);

    links.add(next);
    keepUnsavedText(next.connection, { locks });
  }
  await idle();
  expect(after.text).toBe(TYPED);
  expect(after.refusals).toBeLessThan(2);
  expect(told()).toBe(0);
  if (way === "reconnects") {
    session.edit(typedOn("in the line above"));
    await idle();
    expect(after.text).toBe(typedOn("in the line above"));
  }
});

test.each(WAYS.flatMap((way) => [true, false].map((dirty) => ({ way, dirty }))))(
  "text of a document that is gone doesn't go into the one at its path unseen: the window $way, that is unsaved: $dirty",
  async ({ way, dirty }) => {
    const gone = new FakeDocument(FILE, "monday");
    const link = fakeLink(gone);

    gone.id = "first";
    const { session, stop } = open(link);

    keepUnsavedText(link.connection, { locks });
    await idle();
    link.drop();
    session.edit(`${FILE}typed\n`);
    const there = new FakeDocument("another\nfile\n", "monday");

    there.id = "second";
    if (dirty) there.typedElsewhere("another\nfile\nof theirs\n");
    if (way === "reconnects") link.connect(there);
    else {
      window.dispatchEvent(new Event("pagehide"));
      stop();
      const next = fakeLink(there);

      links.add(next);
      keepUnsavedText(next.connection, { locks });
    }
    await idle();
    expect(there.text).toContain("typed\n");
    expect(there.conflict || told() === 1).toBe(true);
    if (dirty) expect(there.text).toContain("another\nfile\nof theirs\n");
  },
);

test("a window with nothing of its own takes the document that came to its path", async () => {
  const gone = new FakeDocument(FILE, "monday");
  const link = fakeLink(gone);

  gone.id = "first";
  const { session } = open(link);

  await idle();
  link.drop();
  const there = new FakeDocument("another\n", "monday");

  there.id = "second";
  link.connect(there);
  await idle();
  expect(session.text()).toBe("another\n");
  expect(session.unsaved()).toBe(false);
  session.edit("another\nmine\n");
  await idle();
  expect(there.text).toBe("another\nmine\n");
  expect(told()).toBe(0);
});

test("a file that left the folder says so, and what is typed stays here and is kept", async () => {
  const document = new FakeDocument(FILE, "monday");
  const link = fakeLink(document);
  const { session, states, stop } = open(link);

  keepUnsavedText(link.connection, { locks });
  await idle();
  document.movesTo("../b.ts");
  session.edit(TYPED);
  await idle();
  expect(states.at(-1)?.unreadable).toBe("a.ts was moved out of this folder");
  expect(session.text()).toBe(TYPED);
  expect(session.unsaved()).toBe(true);
  window.dispatchEvent(new Event("pagehide"));
  stop();
  expect(localStorage).toHaveLength(1);
});

test("text is kept until the new server has it, also once the link is back", async () => {
  const link = fakeLink(new FakeDocument(FILE, "monday"));
  const { session, stop } = open(link);

  keepUnsavedText(link.connection, { locks });
  await idle();
  session.edit(TYPED);
  await idle();
  link.drop();
  const after = new FakeDocument(FILE, "tuesday");

  link.connect(after);
  window.dispatchEvent(new Event("pagehide"));
  stop();
  expect(localStorage).toHaveLength(1);
});

test("two panes of one file keep the text of both, and another server's page takes neither", async () => {
  const link = fakeLink(new FakeDocument(FILE, "monday"));
  const left = open(link);
  const right = open(link);

  keepUnsavedText(link.connection, { locks });
  await idle();
  link.drop();
  left.session.edit(TYPED);
  right.session.edit("first\none\nlast\nbelow\n");
  window.dispatchEvent(new Event("pagehide"));
  for (const { stop } of [left, right]) stop();
  expect(localStorage).toHaveLength(2);

  const after = new FakeDocument(FILE, "tuesday");

  const other = fakeLink(new FakeDocument(FILE, "tuesday"), "laptop");

  keepUnsavedText(other.connection, { locks });
  await idle();
  expect(localStorage).toHaveLength(2);
  keepUnsavedText(fakeLink(after).connection, { locks });
  await idle();
  expect(after.text).toBe("first\none\nadded\nlast\nbelow\n");
  expect(localStorage).toHaveLength(0);
});

function onDisk(...texts: readonly object[]) {
  const kept = new Map(texts.map((text, index) => [String(index), JSON.stringify(text)]));
  const drops: string[] = [];
  let writes = true;

  return {
    kept,
    drops,
    failDrops: () => {
      writes = false;
    },
    keptTexts: async () => [...kept].map(([id, stored]) => ({ id, stored })),
    setAsideText: vi.fn(async (_text: ShellAsideText): Promise<void> => undefined),
    dropKeptText: async (id: string) => {
      drops.push(id);
      if (!writes) throw new Error("The window went away.");
      kept.delete(id);
    },
  };
}

const SHUT = {
  folder: "/repo",
  path: "a.ts",
  base: FILE,
  disk: FILE,
  held: TYPED,
  text: TYPED,
  server: "monday",
  store: "studio",
};

test("text of a file no window had open is given back to the next server, then leaves the disk", async () => {
  const document = new FakeDocument(FILE, "tuesday");
  const link = fakeLink(document);
  const app = onDisk(SHUT);
  const whenDropped: string[] = [];

  links.add(link);
  keepUnsavedText(link.connection, {
    locks,
    app: {
      ...app,
      dropKeptText: (id) => {
        whenDropped.push(document.text);

        return app.dropKeptText(id);
      },
    },
  });
  await idle();
  expect(document).toMatchObject({ text: TYPED, dirty: true, conflict: false });
  expect(whenDropped).toEqual([TYPED]);
  expect(app.kept.size).toBe(0);
});

test("a crash before the text left the disk doesn't give it twice", async () => {
  const document = new FakeDocument(FILE, "tuesday");
  const app = onDisk(SHUT);

  app.failDrops();
  for (let start = 0; start < 2; start += 1) {
    const link = fakeLink(document);

    links.add(link);
    keepUnsavedText(link.connection, { locks, app });
    await idle();
  }
  expect(app.drops).toHaveLength(2);
  expect(document.text).toBe(TYPED);
  expect(document.version).toBe(2);
});

test("text whose file can't be opened is set aside, and leaves the disk once the owner answered", async () => {
  const document = new FakeDocument(FILE, "tuesday");
  const link = fakeLink(document);
  const app = onDisk(SHUT, { ...SHUT, store: "laptop" });
  const answered = Promise.withResolvers<void>();

  vi.spyOn(document, "change").mockImplementation(() => {
    throw new ServerError("not_found", "/repo is not a folder");
  });
  app.setAsideText.mockReturnValue(answered.promise);
  links.add(link);
  keepUnsavedText(link.connection, { locks, app });
  await idle();
  expect(app.setAsideText).toHaveBeenCalledExactlyOnceWith({
    path: "/repo/a.ts",
    text: TYPED,
    why: "/repo is not a folder",
  });
  expect(app.kept.size).toBe(2);
  answered.resolve();
  await idle();
  expect([...app.kept.keys()], "another server's text stays").toEqual(["1"]);
});

test("a server that is stopping takes no text, and the text stays on disk without a word", async () => {
  const document = new FakeDocument(FILE, "tuesday");
  const link = fakeLink(document);
  const app = onDisk(SHUT);

  vi.spyOn(document, "change").mockImplementation(() => {
    throw new ServerError("canceled", "the server is stopping, so nothing was changed");
  });
  links.add(link);
  keepUnsavedText(link.connection, { locks, app });
  await idle();
  expect(app.setAsideText).not.toHaveBeenCalled();
  expect(app.kept.size).toBe(1);
});

test("text dropped in a server that didn't stop after all doesn't come back", async () => {
  const document = new FakeDocument(FILE, "monday");
  const link = fakeLink(document);
  const app = onDisk(SHUT);

  links.add(link);
  keepUnsavedText(link.connection, { locks, app });
  await idle();
  expect(document.text).toBe(FILE);
  expect(app.kept.size).toBe(0);
});

const LATER = [
  ["typed in the kept line", "first\none\nadded more\nlast\n"],
  ["took the kept line out", "first\none more\nlast\n"],
  ["undid all of it", FILE],
  ["typed nothing", TYPED],
] as const;

test.each(LATER.flatMap(([what, text]) => WAYS.map((way) => ({ what, text, way }))))(
  "after a crash the text that went on from what a stop kept takes its place: $what, window $way",
  async ({ text, way }) => {
    const first = new FakeDocument(FILE, "monday");

    first.text = TYPED;
    const before = first.restarted("tuesday");
    const link = fakeLink(before);
    const windows = [open(link), open(link)];

    keepUnsavedText(link.connection, { locks });
    await idle();
    windows[0]?.session.edit(text);
    await idle();
    expect(before.text).toBe(text);

    link.drop();
    if (way === "reloads") {
      window.dispatchEvent(new Event("pagehide"));
      for (const { stop } of windows) stop();
    }
    const after = FakeDocument.crashed(before, TYPED, "wednesday");

    link.connect(after);
    if (way === "reloads") {
      keepUnsavedText(link.connection, { locks });
      open(link);
    }
    await idle();
    expect(after.text).toBe(way === "reloads" && text === FILE ? TYPED : text);
    expect(after.dirty).toBe(after.text !== FILE);
    expect(told()).toBe(0);
  },
);

test("text typed elsewhere in what a stop kept stays, when a window gives its own after a crash", async () => {
  const first = new FakeDocument(FILE, "monday");

  first.text = TYPED;
  const before = first.restarted("tuesday");
  const link = fakeLink(before);
  const { session } = open(link);

  await idle();
  session.edit("first\none\nadded\nhere\nlast\n");
  await idle();
  link.drop();
  const after = FakeDocument.crashed(before, TYPED, "wednesday");

  after.typedElsewhere("first\nthere\none\nadded\nlast\n");
  link.connect(after);
  await idle();
  expect(after.text.split("\n").toSorted()).toEqual(
    ["", "added", "first", "here", "last", "one", "there"].toSorted(),
  );
});
