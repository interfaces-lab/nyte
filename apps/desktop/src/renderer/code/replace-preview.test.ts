import type { WorkspaceMatch } from "@nyte-ai/sdk/server";
import { describe, expect, test } from "vitest";
import { replacementFor, replacePattern } from "./replace-preview.ts";

function at(text: string, found: string): WorkspaceMatch {
  return { line: 1, column: text.indexOf(found) + 1, length: found.length, text };
}

describe("replacementFor", () => {
  test("gives the replacement as typed for a query taken as written, in any case", () => {
    const query = { text: "hello", regex: false, caseSensitive: false };
    const pattern = replacePattern(query);

    expect(pattern).toBeDefined();
    if (pattern === undefined) return;
    expect(replacementFor(at("😀 say Hello", "Hello"), pattern, query, "bye $1")).toBe("bye $1");
  });

  test("expands a regex's groups as Go's Regexp.Expand does", () => {
    const query = {
      text: String.raw`get(?P<field>\w+)\((\w+)\)`,
      regex: true,
      caseSensitive: true,
    };
    const pattern = replacePattern(query);
    const match = at("v := getName(user)", "getName(user)");
    const expand = (template: string): string | undefined =>
      pattern === undefined ? undefined : replacementFor(match, pattern, query, template);

    expect(
      Object.fromEntries(
        [
          "$2.${field}$$",
          "$1",
          "${1}x",
          "$1x",
          "$field",
          "${field}",
          "$0",
          "$$",
          "$9",
          "$missing",
          "$01",
          "$-",
          "${1",
          "$",
        ].map((template) => [template, expand(template)]),
      ),
    ).toEqual({
      "$2.${field}$$": "user.Name$",
      $1: "Name",
      "${1}x": "Namex",
      $1x: "",
      $field: "Name",
      "${field}": "Name",
      $0: "getName(user)",
      $$: "$",
      $9: "",
      $missing: "",
      $01: "",
      "$-": "$-",
      "${1": "${1",
      $: "$",
    });
  });

  test("gives nothing where the query doesn't match at the match's column with its length", () => {
    const query = { text: "a+", regex: true, caseSensitive: true };
    const pattern = replacePattern(query);

    expect(pattern).toBeDefined();
    if (pattern === undefined) return;
    expect(replacementFor({ line: 1, column: 2, length: 1, text: "aa" }, pattern, query, "b")).toBe(
      undefined,
    );
    expect(replacementFor({ line: 1, column: 1, length: 1, text: "aa" }, pattern, query, "b")).toBe(
      undefined,
    );
  });
});
