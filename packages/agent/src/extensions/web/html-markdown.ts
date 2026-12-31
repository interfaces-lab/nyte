import { truncateUtf8 } from "../../read.ts";
import { Parser } from "htmlparser2";

type Close = () => void;

type Attributes = Partial<Record<string, string>>;

type Code = { kind: "inline"; text: string } | { kind: "block"; text: string; language?: string };

interface Table {
  rows: string[][];
  depth: number;
  row?: string[];
  caption: string;
  spans: boolean;
}

const omitted = new Set(["script", "style", "noscript", "iframe", "object", "embed"]);

const hidden = new Set([...omitted, "head", "meta", "link", "template"]);

const blocks =
  /^(?:address|article|aside|div|dl|fieldset|figcaption|figure|footer|form|header|main|nav|p|section|pre|table|blockquote|ol|ul)$/u;

const markers = new Map(
  Object.entries({ strong: "**", b: "**", em: "*", i: "*", s: "~~", strike: "~~", del: "~~" }),
);

const MAX_BYTES = 5 * 1024 * 1024;

const CONTENT_BYTES = MAX_BYTES - 64 * 1024;

/** Streams visible HTML into bounded Markdown, preserving whitespace in code. */
export function htmlToMarkdown(html: string): string {
  const output: string[] = [];
  const literals: number[] = [];
  let bytes = 0;
  let last: string | undefined;
  let space = false;
  let indent = "";
  let pendingIndent = "";
  let quote = "";
  let pendingQuote = "";
  let blockCount = 0;
  let marker: { index: number; leadingSpace: boolean } | undefined;
  let link:
    | { suffix: string; open: boolean; code?: Code; close(reason: "nested" | "end"): void }
    | undefined;
  let code: Code | undefined;
  let ordered: { next: number } | undefined;
  let table: Table | undefined;
  let cell = false;
  let details: "closed" | "summary" | undefined;

  function append(value: string, limit = MAX_BYTES) {
    if (!value || bytes >= limit) return;
    const part = truncateUtf8(value, limit - bytes);
    output.push(part);
    bytes += Buffer.byteLength(part);
    last = part.at(-1) ?? last;
  }

  function take(start: number) {
    const value = output.splice(start).join("");
    bytes -= Buffer.byteLength(value);
    return value.replaceAll(/[\t\r\n ]+/gu, " ").trim();
  }

  function prefix(kind: "open" | "text" | "syntax") {
    if (space && kind !== "syntax") {
      space = false;
      if (marker && output.length === marker.index + 1) {
        output[marker.index] = ` ${output[marker.index]}`;
        marker.leadingSpace = true;
        bytes++;
      } else if (last && last !== " " && last !== "\n") append(" ");
    }
    if (!cell) {
      append(pendingQuote);
      pendingQuote = "";
    }
  }

  function inline(value: string, kind: "text" | "open" | "syntax" = "syntax") {
    prefix(kind);
    append(pendingIndent);
    pendingIndent = "";
    if (link && !link.open) {
      append("[");
      link.open = true;
    }
    append(value, kind === "text" ? CONTENT_BYTES : MAX_BYTES);
  }

  function block() {
    if (link?.open) {
      append(link.suffix);
      link.open = false;
    }
    space = false;
    append("\n\n");
    blockCount++;
    pendingQuote = quote;
    pendingIndent = indent;
  }

  function text(value: string) {
    if (code) {
      code.text += value;
      return;
    }
    const words = value.replaceAll(/[\t\n\f\r ]+/gu, " ");
    space ||= words.startsWith(" ");
    const escaped = words
      .replaceAll(/^ | $/gu, "")
      .replaceAll(/[\\`*_[\]<>|~]|(?<=^| )[#+-]/gu, String.raw`\$&`)
      .replaceAll(/(^| )(\d+)\./gu, String.raw`$1$2\.`);
    if (escaped) inline(escaped, "text");
    space ||= words.endsWith(" ");
  }

  function finishCode(value: Code) {
    if (value.kind === "inline") {
      if (!value.text) return;
      prefix("open");
    } else {
      if (cell) return text(value.text);
      block();
    }
    const raw = fenced(value, quote, CONTENT_BYTES - bytes);
    if (!raw) return;
    if (!table) literals.push(output.length);
    append(raw);
    if (value.kind === "block") block();
  }

  function openLink(suffix: string): Close {
    if (!code || code === link?.code) link?.close("nested");
    const before = code;
    if (before) {
      finishCode(before);
      before.text = "";
      code = { kind: "inline", text: "" };
    }
    const inside = code;
    let closed = false;
    function close(reason: "nested" | "end" = "end") {
      if (closed) return;
      closed = true;
      if (before && inside) {
        if (link?.open) finishCode(inside);
        else before.text += inside.text;
        code = before;
      }
      if (link?.open || (reason === "end" && !before && last && last !== "\n")) append(suffix);
      link = undefined;
    }
    link = { suffix, open: true, close, code };
    inline("[", "open");
    return close;
  }

  function emphasize(token: string): Close {
    inline(token, "open");
    const previous = marker;
    const start = { index: output.length - 1, leadingSpace: false };
    const line = blockCount;
    marker = start;
    return () => {
      marker = previous;
      if (line !== blockCount || output.length === start.index + 1) output[start.index] = "";
      else inline(token);
      space ||= start.leadingSpace;
    };
  }

  function openTable(): Close {
    const start = output.length;
    const current: Table = { rows: [], depth: 1, caption: "", spans: false };
    table = current;
    return () => {
      table = undefined;
      const { rows, caption, spans } = current;
      for (const heading of [take(start), caption]) {
        if (!heading) continue;
        append(heading);
        block();
      }
      const width = rows.at(0)?.length ?? 0;
      if (!spans && width && rows.every((row) => row.length === width)) {
        const prefix = quote + pendingIndent;
        pendingIndent = "";
        append(`${prefix}| ${rows[0].join(" | ")} |\n${prefix}|${" --- |".repeat(width)}`);
        for (let i = 1; i < rows.length; i++) append(`\n${prefix}| ${rows[i].join(" | ")} |`);
      } else {
        append(rows.map((row) => row.join(" | ")).join("\n\n"));
      }
    };
  }

  function tablePart(name: string, attrs: Attributes): Close | undefined {
    const current = table;
    if (!current || (current.depth > 1 && name !== "caption")) {
      space ||= name !== "caption";
      return;
    }
    if (name === "tr") {
      current.row = [];
      current.rows.push(current.row);
      return () => {
        current.row = undefined;
        space = true;
      };
    }
    const start = output.length;
    const previous = cell;
    cell ||= name !== "caption";
    current.spans ||= name !== "caption" && !!(attrs.colspan || attrs.rowspan);
    return () => {
      cell = previous;
      const value = take(start);
      if (name === "caption") current.caption = value;
      else current.row?.push(value.replaceAll(/(?<!\\)\|/gu, String.raw`\|`));
    };
  }

  function capture(value: Code): Close {
    code = value;
    return () => {
      code = undefined;
      finishCode(value);
    };
  }

  const tags: Partial<Record<string, (attrs: Attributes) => Close | undefined>> = {
    a: ({ href, title }) => openLink(destination(href, title)),
    img({ alt = "", src, title }) {
      const suffix = destination(src, title);
      const room = CONTENT_BYTES - bytes - 2 - Buffer.byteLength(suffix);
      inline(
        `![${truncateUtf8(alt.replaceAll(/([\\\]])/gu, String.raw`\$1`), room)}${suffix}`,
        "open",
      );
    },
    code: () => (code ? undefined : capture({ kind: "inline", text: "" })),
    pre: () => capture({ kind: "block", text: "" }),
    blockquote() {
      quote = pendingQuote = `${quote}> `.slice(0, 16);
    },
    ul() {
      ordered = undefined;
    },
    ol({ start }) {
      const value = Number.parseInt(start ?? "");
      ordered = { next: Number.isNaN(value) ? 1 : value };
    },
    li(attrs) {
      block();
      const value = Number.parseInt(attrs.value ?? "");
      if (ordered && !Number.isNaN(value)) ordered.next = value;
      const previous = indent;
      const prefix = `${indent.slice(0, 24)}${ordered ? `${ordered.next++}.` : "-"} `;
      indent = " ".repeat(prefix.length);
      pendingIndent = "";
      inline(prefix);
      return () => {
        indent = previous;
        block();
      };
    },
    table: openTable,
    dt() {
      block();
      inline("**");
      return () => inline("**");
    },
    dd() {
      inline("\n: ");
      return block;
    },
    br() {
      space = false;
      inline("  \n");
      pendingQuote = quote;
    },
    hr() {
      block();
      inline("---");
      block();
    },
  };

  function open(name: string, attrs: Attributes): Close | undefined {
    if (code?.kind === "block") {
      if (name === "br") code.text += "\n";
      if (name === "code" && attrs.class) {
        code.language = attrs.class.match(/(?:language-|lang-)([^\s]+)/u)?.[1];
      }
      return;
    }
    const token = markers.get(name);
    if (token) return emphasize(token);
    if (name === "details" || name === "summary") {
      const previous = name === "summary" && details ? "closed" : details;
      if (name === "details") details = attrs.open === undefined ? "closed" : undefined;
      else if (details) details = "summary";
      block();
      return () => {
        details = previous;
        block();
      };
    }
    if (/^h[1-6]$/u.test(name)) {
      block();
      inline(`${"#".repeat(Number(name[1]))} `);
      return block;
    }
    if (/^(?:tr|td|th|caption)$/u.test(name)) return tablePart(name, attrs);
    const enter = Object.hasOwn(tags, name) ? tags[name] : undefined;
    if (!blocks.test(name)) return enter?.(attrs);
    const suspended = link;
    if (suspended) block();
    link = undefined;
    if (name === "table" && table) {
      const parent = table;
      parent.depth++;
      space = true;
      return () => {
        parent.depth--;
        space = true;
      };
    }
    const previousQuote = quote;
    const previousList = ordered;
    const separate = name !== "pre";
    if (separate && !(name === "p" && last === " ")) block();
    const close = enter?.(attrs);
    return () => {
      close?.();
      quote = previousQuote;
      ordered = previousList;
      if (separate) block();
      link = suspended;
    };
  }

  let stack: (Close | undefined)[] | undefined = [];
  let skip = 0;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (
        skip ||
        hidden.has(name) ||
        Object.hasOwn(attrs, "hidden") ||
        attrs["aria-hidden"]?.toLowerCase() === "true" ||
        (details === "closed" && name !== "summary")
      ) {
        skip++;
        return;
      }
      if (!stack || stack.length >= 10_000) {
        stack = undefined;
        code = undefined;
        space = true;
      } else stack.push(open(name, attrs));
    },
    ontext(value) {
      if (!skip) text(value);
    },
    onclosetag() {
      if (skip) skip--;
      else stack?.pop()?.();
    },
  });
  for (let index = 0; index < html.length; index += 64 * 1024) {
    parser.write(html.slice(index, index + 64 * 1024));
  }
  parser.end();

  let result = "";
  let start = 0;
  for (const index of literals) {
    result += normalize(output.slice(start, index).join("")) + output[index];
    start = index + 1;
  }
  result += normalize(output.slice(start).join(""));
  return truncateUtf8(result.trim(), MAX_BYTES);
}

/** Returns the page's text without embedded scripts, styles or objects. */
export function htmlToText(html: string): string {
  let result = "";
  let skip = 0;
  new Parser({
    onopentag(name) {
      if (skip || omitted.has(name)) skip++;
    },
    ontext(value) {
      if (!skip) result += value;
    },
    onclosetag() {
      if (skip) skip--;
    },
  }).end(html);
  return result.trim();
}

function fenced(code: Code, quote: string, available: number): string {
  let ticks = 0;
  let tildes = 0;
  for (const [run] of code.text.matchAll(/`+|~+/gu)) {
    if (run[0] === "`") ticks = Math.max(ticks, run.length);
    else tildes = Math.max(tildes, run.length);
  }

  if (code.kind === "inline") {
    const fence = "`".repeat(ticks + 1);
    const limit = available - fence.length * 2;
    let value = truncateUtf8(code.text, limit);
    while (value) {
      const pad = /^[ `]|[ `]$/u.test(value) && !/^ +$/u.test(value) ? " " : "";
      const size = Buffer.byteLength(value);
      if (size + pad.length * 2 <= limit) return `${fence}${pad}${value}${pad}${fence}`;
      value = truncateUtf8(value, size - 1);
    }
    return "";
  }
  const fence = (ticks <= tildes ? "`" : "~").repeat(Math.max(3, Math.min(ticks, tildes) + 1));
  const prefix = `${fence}${code.language ?? ""}\n`;
  let value = code.text;
  for (;;) {
    const raw = `${prefix}${value}${value.endsWith("\n") ? "" : "\n"}${fence}`;
    const formatted = quote ? raw.replaceAll(/^/gmu, quote) : raw;
    const excess = Buffer.byteLength(formatted) - available;
    if (excess <= 0) return formatted;
    if (!value) return "";
    value = truncateUtf8(value, Buffer.byteLength(value) - excess);
  }
}

function destination(url = "", title?: string): string {
  const href = url.replaceAll(/([\\()])/gu, String.raw`\$1`).replaceAll(/[\t\n\r ]+/gu, "%20");
  if (!title) return `](${href})`;
  const label = title.replaceAll(/[\t\n\r ]+/gu, " ").trim();
  return `](${href} "${label.replaceAll(/[\\"]/gu, String.raw`\$&`)}")`;
}

function normalize(value: string): string {
  return value
    .replaceAll(/[ \t]+\n/gu, (space) => (space.startsWith("  ") ? "  \n" : "\n"))
    .replaceAll(/\n{3,}/gu, "\n\n")
    .replaceAll(
      /^((?:> )+)(.*)\n\n(?=((?:> )+))/gmu,
      (gap, before: string, line: string, after: string) =>
        before.length === after.length
          ? gap
          : `${before}${line}\n${before.slice(0, after.length).trimEnd()}\n`,
    );
}
