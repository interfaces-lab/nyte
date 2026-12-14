import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileHostStore } from "../../src/server/hosts.ts";
import {
  ATTACHMENT_LIMIT,
  attachmentsFor,
  namedPaths,
  remoteUploader,
  startFolder,
} from "../../src/server/remote-files.ts";
import type { RemoteStat } from "../../src/server/remote-files.ts";
import { callbackPort } from "../../src/server/remote.ts";

const scratch = mkdtempSync(join(tmpdir(), "nyte-remote-"));

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function server(folders: readonly string[], files: readonly string[] = []): RemoteStat {
  return async (path) =>
    folders.includes(path)
      ? { exists: true, folder: true }
      : { exists: files.includes(path), folder: false };
}

test("a remote TUI works in the same path on the server, else the same place under its home, else its home", async () => {
  const home = "/Users/aria";
  const cwd = "/Users/aria/code/api";

  expect(
    await startFolder({
      localCwd: cwd,
      localHome: home,
      serverHome: "/Users/studio",
      statRemote: server([cwd]),
    }),
  ).toBe(cwd);
  expect(
    await startFolder({
      localCwd: cwd,
      localHome: home,
      serverHome: "/Users/studio",
      statRemote: server(["/Users/studio/code/api"]),
    }),
  ).toBe("/Users/studio/code/api");
  expect(
    await startFolder({
      localCwd: cwd,
      localHome: home,
      serverHome: "/Users/studio",
      statRemote: server([]),
    }),
  ).toBe("/Users/studio");
  expect(
    await startFolder({
      localCwd: cwd,
      localHome: home,
      serverHome: undefined,
      statRemote: server([]),
    }),
  ).toBe(cwd);
});

test("a message names files the way a terminal pastes a dropped one", () => {
  const text = [
    "why does /Users/aria/Desktop/chart.png dip?",
    "and ~/Desktop/notes.md,",
    String.raw`and /Users/aria/My\ Files/a.txt`,
    "and '/Users/aria/two words.pdf'",
    "not @file:///work/a.ts, [$review](/skills/review) or https://example.com/x",
  ].join(" ");

  expect(namedPaths(text, "/Users/aria")).toEqual([
    "/Users/aria/two words.pdf",
    "/Users/aria/Desktop/chart.png",
    "/Users/aria/Desktop/notes.md",
    "/Users/aria/My Files/a.txt",
  ]);
});

test("only a file this Mac has and the server doesn't goes with the message", async () => {
  const here = join(scratch, "chart.png");
  const both = join(scratch, "both.txt");
  const folder = join(scratch, "folder");

  writeFileSync(here, "png");
  writeFileSync(both, "txt");
  mkdirSync(folder);

  const { files, refused } = await attachmentsFor({
    text: `look at ${here} ${both} ${folder} ${join(scratch, "missing.txt")}`,
    localHome: scratch,
    statRemote: server([], [both]),
  });

  expect(refused).toBeNull();
  expect(files).toEqual([{ kind: "local", name: "chart.png", uri: here }]);
});

test("a file over the limit stops the message with a reason", async () => {
  const big = join(scratch, "video.mov");

  writeFileSync(big, "");
  truncateSync(big, ATTACHMENT_LIMIT + 1);

  expect(await attachmentsFor({ text: big, localHome: scratch, statRemote: server([]) })).toEqual({
    files: [],
    refused: "video.mov is over 100 MB, so it can't be sent.",
  });
});

test("an upload puts the file's bytes on the server and answers what it kept", async () => {
  const file = join(scratch, "notes.md");
  const seen: { readonly url: string; readonly body: string }[] = [];

  writeFileSync(file, "# notes");
  const listening = Bun.serve({
    port: 0,
    async fetch(request) {
      seen.push({ url: request.url, body: await request.text() });

      return Response.json({
        path: "/uploads/notes.md",
        name: "notes.md",
        mime: "text/markdown",
        size: 7,
      });
    },
  });

  try {
    const kept = await remoteUploader(`http://127.0.0.1:${String(listening.port)}`)({
      chat: "chat_00000000-0000-7000-8000-000000000001",
      file: {
        kind: "local",
        id: "8c1f2e9a-0000-4000-8000-000000000001",
        name: "notes.md",
        uri: file,
      },
      signal: new AbortController().signal,
    });

    expect(kept.path).toBe("/uploads/notes.md");
    expect(seen[0]?.body).toBe("# notes");
    expect(seen[0]?.url).toContain(
      "/api/attachments?chat=chat_00000000-0000-7000-8000-000000000001",
    );
  } finally {
    await listening.stop();
  }
});

test("a sign-in page's localhost callback port is the one to open first", () => {
  expect(
    callbackPort("https://claude.ai/oauth?redirect_uri=http%3A%2F%2Flocalhost%3A53692%2Fcallback"),
  ).toBe(53_692);
  expect(callbackPort("https://auth.openai.com/x?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455")).toBe(
    1455,
  );
  expect(
    callbackPort("https://example.com/x?redirect_uri=https%3A%2F%2Fexample.com%2Fdone"),
  ).toBeNull();
  expect(callbackPort("https://example.com/no-callback")).toBeNull();
});

test("the hosts this Mac paired with are kept by ID and found by name", async () => {
  const store = fileHostStore(join(scratch, "home", "hosts.json"));

  store.save({ id: "srv_1", name: "studio", address: "https://studio.tail.ts.net" });
  store.save({ id: "srv_1", name: "studio", address: "https://studio-2.tail.ts.net" });
  store.save({ id: "srv_2", name: "mini", address: "https://mini.tail.ts.net" });

  expect(store.load()).toHaveLength(2);
  expect(store.find("Studio")?.address).toBe("https://studio-2.tail.ts.net");
  expect(store.find("https://mini.tail.ts.net/")?.id).toBe("srv_2");
  expect(store.find("https://MINI.tail.ts.net:443/")?.id).toBe("srv_2");
  expect(store.find("nowhere")).toBeUndefined();
  expect(fileHostStore(join(scratch, "none.json")).load()).toEqual([]);

  store.save({ id: "srv_3", name: "mini", address: "https://mini.tail.ts.net" });
  expect(store.find("mini")?.id).toBe("srv_3");
  expect(store.find("https://mini.tail.ts.net")?.id).toBe("srv_3");

  expect(
    callbackPort("https://auth.example.com/x?redirect_uri=http%3A%2F%2Flocalhost%3A0"),
  ).toBeNull();
  expect(
    callbackPort("https://auth.example.com/x?redirect_uri=http%3A%2F%2Flocalhost%3A80"),
  ).toBeNull();
  expect(
    callbackPort("https://auth.example.com/x?redirect_uri=ftp%3A%2F%2Flocalhost%3A5000"),
  ).toBeNull();

  expect(
    await startFolder({
      localCwd: "/Users/aria/..work",
      localHome: "/Users/aria",
      serverHome: "/Users/studio",
      statRemote: server(["/Users/studio/..work"]),
    }),
  ).toBe("/Users/studio/..work");
});
