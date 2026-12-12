import { describe, expect, it } from "vitest";
import { streamingMarkdown } from "../src/chat/streaming-markdown.ts";

describe("live Markdown", () => {
  it("keeps finished paragraphs byte-for-byte while repairing the live tail", () => {
    for (const separator of ["\n\n", "\r\n\r\n"]) {
      const prefix = [
        "### Plan",
        "Estimate 20~25 seconds. See [logs][ref].",
        "[ref]: /logs",
        "",
      ].join(separator);
      expect(streamingMarkdown(`${prefix}**Read the`)).toBe(`${prefix}**Read the**`);
      expect(streamingMarkdown(`${prefix}**Read the logs**`)).toBe(`${prefix}**Read the logs**`);
      expect(streamingMarkdown(prefix)).toBe(prefix);
    }
  });

  it("repairs open spans on the last wrapped line but leaves ordinary prose alone", () => {
    expect(streamingMarkdown("")).toBe("");
    expect(streamingMarkdown("A\n\nwrapped\n**a span")).toBe("A\n\nwrapped\n**a span**");
    expect(streamingMarkdown("A\n\nUse `pnpm")).toBe("A\n\nUse `pnpm`");
    expect(streamingMarkdown("A\n\nPlain text  ")).toBe("A\n\nPlain text  ");
  });

  it("leaves incomplete media and links for the native streaming filter", () => {
    for (const text of [
      "See [logs](https://example.org/a_b",
      "![long_name](file:///a",
      "[ref]: /local",
      "![photo][ref]\n\n[ref]: /img.png",
    ]) {
      expect(streamingMarkdown(text)).toBe(text);
    }
  });

  it("never closes markup inside a code fence or display equation with blank lines", () => {
    for (const fence of ["```", "~~~", "````", "$$"]) {
      const open = `Intro\n\n${fence}\nfirst line\n\n**literal`;
      expect(streamingMarkdown(open)).toBe(open);
      const closed = `${open}\n${fence}`;
      expect(streamingMarkdown(closed)).toBe(closed);
      expect(streamingMarkdown(`${closed}\n\n**next`)).toBe(`${closed}\n\n**next**`);
    }
  });

  it("recognizes a closing code fence followed directly by live prose", () => {
    const input = "```ts\n\nconst x = 1;\n```\n**bold";
    expect(streamingMarkdown(input)).toBe(`${input}**`);
  });

  it("preserves a table and its image while the next paragraph grows", () => {
    const table = "| Item | Photo |\n| --- | --- |\n| A | ![A](file:///a.png) |";
    expect(streamingMarkdown(`${table}\n\n*done`)).toBe(`${table}\n\n*done*`);
  });

  it("replaces the old prefix on edits and reconnect snapshots", () => {
    expect(streamingMarkdown("Original\n\n**work")).toBe("Original\n\n**work**");
    expect(streamingMarkdown("Changed\n\n**work")).toBe("Changed\n\n**work**");
    expect(streamingMarkdown("Changed")).toBe("Changed");
  });
});
