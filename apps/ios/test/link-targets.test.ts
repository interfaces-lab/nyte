import { describe, expect, it } from "vitest";
import {
  FILE_LINK,
  LOOPBACK_LINK,
  fileLinkPath,
  fileName,
  onLoopback,
  linkTarget,
  placeInFolder,
} from "../src/chat/link-targets.ts";

const LOOPBACK = [
  "http://localhost:5173",
  "http://localhost:5173/",
  "https://localhost/app?x=1",
  "http://LOCALHOST:3000/",
  "http://app.localhost:8080/path",
  "http://127.0.0.1:8000",
  "http://127.12.0.254/",
  "http://0.0.0.0:4000/",
  "http://[::1]:5173/",
  "http://user:secret@localhost:9000/",
  "http://localhost.:5173/",
] as const;

const NOT_LOOPBACK = [
  "https://example.com",
  "https://localhost.example.com/",
  "http://mylocalhost:3000/",
  "http://127.0.0.256/",
  "http://128.0.0.1/",
  "http://10.0.0.5:5173/",
  "http://[::2]/",
  "http://example.com/?next=http://localhost:3000",
  "ftp://localhost/",
  "localhost:5173",
] as const;

describe("onLoopback", () => {
  it.each(LOOPBACK)("sends %s to the Mac", (url) => {
    expect(onLoopback(url)).toBe(true);
  });

  it.each(NOT_LOOPBACK)("leaves %s to this iPhone", (url) => {
    expect(onLoopback(url)).toBe(false);
  });

  it("agrees with the pattern native Markdown uses for the long-press menu", () => {
    const pattern = new RegExp(LOOPBACK_LINK, "u");
    const lowercase = [...LOOPBACK, ...NOT_LOOPBACK].filter(
      (url) => url === url.toLowerCase() && !url.includes("localhost.:"),
    );

    for (const url of lowercase) expect([url, pattern.test(url)]).toEqual([url, onLoopback(url)]);
  });
});

describe("linkTarget", () => {
  it("calls a link a file exactly when native Markdown gives it the file look", () => {
    const pattern = new RegExp(FILE_LINK, "u");

    for (const url of ["src/a.ts", "./a.ts", "/abs/a.ts", "file:///a.ts", "a b.ts"]) {
      expect(pattern.test(url)).toBe(true);
      expect(linkTarget(url).kind).toBe("file");
    }

    for (const url of ["https://a.dev", "agent:abc", "#top", "mailto:x@y.z"]) {
      expect(pattern.test(url)).toBe(false);
      expect(linkTarget(url).kind).not.toBe("file");
    }
  });
});

describe("placeInFolder", () => {
  const root = "/Users/me/repo";

  it("reads relative paths from the folder", () => {
    expect(placeInFolder("src/a.ts", undefined)).toEqual({ kind: "inside", path: "src/a.ts" });
    expect(placeInFolder("./src//a.ts", undefined)).toEqual({ kind: "inside", path: "src/a.ts" });
    expect(placeInFolder("src/../lib/b.ts", undefined)).toEqual({
      kind: "inside",
      path: "lib/b.ts",
    });
  });

  it("reads absolute paths inside the folder relative to it", () => {
    expect(placeInFolder("/Users/me/repo/src/a.ts", root)).toEqual({
      kind: "inside",
      path: "src/a.ts",
    });
    expect(placeInFolder("/Users/me/repo/src/a.ts", `${root}/`)).toEqual({
      kind: "inside",
      path: "src/a.ts",
    });
  });

  it("refuses paths outside the folder", () => {
    expect(placeInFolder("../secrets.env", undefined)).toEqual({ kind: "outside" });
    expect(placeInFolder("src/../../x", undefined)).toEqual({ kind: "outside" });
    expect(placeInFolder("/Users/me/repo-other/a.ts", root)).toEqual({ kind: "outside" });
    expect(placeInFolder("/Users/me/repo/../other/a.ts", root)).toEqual({ kind: "outside" });
    expect(placeInFolder("/etc/hosts", root)).toEqual({ kind: "outside" });
    expect(placeInFolder("~/notes.md", root)).toEqual({ kind: "outside" });
  });

  it("refuses an absolute path when the chat's folder isn't known", () => {
    expect(placeInFolder("/Users/me/repo/a.ts", undefined)).toEqual({ kind: "outside" });
  });

  it("names folders, which Quick Look can't show", () => {
    expect(placeInFolder("src/", undefined)).toEqual({ kind: "folder" });
    expect(placeInFolder(".", undefined)).toEqual({ kind: "folder" });
    expect(placeInFolder(root, root)).toEqual({ kind: "folder" });
  });
});

describe("file link paths", () => {
  it("drops the scheme, fragment and line suffix of a path:line link", () => {
    expect(fileLinkPath("src/a%20b.ts:12")).toBe("src/a b.ts");
    expect(fileLinkPath("file:///Users/me/repo/a.ts:3:4-9#top")).toBe("/Users/me/repo/a.ts");
  });

  it("names a file by its last part", () => {
    expect(fileName("src/chat/a.ts")).toBe("a.ts");
    expect(fileName("src/")).toBe("src");
    expect(fileName("a.ts")).toBe("a.ts");
  });
});
