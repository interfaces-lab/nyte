// Source text and patches, drawn from the text in a prop. The shipped renderer only comes as whole captured
// windows of its own sample, so these repeat its line height, gutter and colours for any text.
import type { CSSProperties, ReactNode } from "react";

const INK = {
  plain: "light-dark(#0a0a0a, #fafafa)",
  comment: "light-dark(#5b5b5b, #b6b6b6)",
  text: "light-dark(#0d692a, #5ecc71)",
  number: "light-dark(#0d637b, #68cdf2)",
  keyword: "light-dark(#ad204e, #ff98ad)",
  call: "light-dark(#6839ce, #c1a9fd)",
  type: "light-dark(#9129a7, #e09ef0)",
  name: "light-dark(#8a4a16, #ffa359)",
  operator: "light-dark(#01637d, #3ec4f0)",
  punctuation: "light-dark(#5b5b5b, #b6b6b6)",
} as const;

const KEYWORDS = new Set(
  "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var export class extends implements let new throw readonly private".split(" "),
);
const TYPES = new Set("any bool byte error float64 int int64 rune string uint number boolean void".split(" "));
const PARTS =
  /(\/\/.*$)|("(?:[^"\\]|\\.)*"|`[^`]*`)|(\b\d[\w.]*\b)|([A-Za-z_]\w*)|([:=+\-*/%<>!&|]+)|([^\w\s])|(\s+)/gu;

function inkOf(match: RegExpExecArray, line: string): string {
  if (match[1] !== undefined) return INK.comment;
  if (match[2] !== undefined) return INK.text;
  if (match[3] !== undefined) return INK.number;
  const word = match[4];
  if (word !== undefined) {
    if (KEYWORDS.has(word)) return INK.keyword;
    if (TYPES.has(word)) return INK.type;
    if (line[match.index + word.length] === "(") return INK.call;
    return /^[A-Z]/u.test(word) && line[match.index - 1] !== "." ? INK.type : INK.name;
  }
  return match[5] !== undefined ? INK.operator : INK.punctuation;
}

/** One line in its colours. The characters from `from` to `to` sit on `mark`, as a changed word does. */
function Line({ text, from = 0, to = 0, mark }: { text: string; from?: number; to?: number; mark?: string }): ReactNode {
  const spans: ReactNode[] = [];
  for (const match of text.matchAll(PARTS)) {
    const start = match.index;
    const color = inkOf(match, text);
    const cuts = [start, ...[from, to].filter((cut) => cut > start && cut < start + match[0].length), start + match[0].length];
    for (const [index, cut] of cuts.slice(0, -1).entries()) {
      const end = cuts[index + 1] ?? cut;
      // The renderer drops plain spaces at the start and end of a span.
      const shown = text.slice(cut, end).replace(/\t/gu, "    ").replace(/ /gu, "\u00a0");
      spans.push(
        <span key={cut} style={{ color, background: mark !== undefined && cut >= from && end <= to ? mark : undefined }}>
          {shown}
        </span>,
      );
    }
  }
  return spans;
}

const block: CSSProperties = {
  width: "100%",
  fontFamily: "var(--nyte-font-family-mono)",
  fontSize: 12,
  lineHeight: "20px",
  whiteSpace: "pre",
  color: INK.plain,
};
const gutter: CSSProperties = {
  flex: "none",
  boxSizing: "border-box",
  textAlign: "right",
  fontVariantNumeric: "tabular-nums",
};

type CodeProps = {
  /** The text, with tabs for its indentation. */
  text?: string;
  /** The number of its first line. */
  first?: number;
  /** The line the cursor is on. 0 for none. */
  current?: number;
};

/** A file in the editor. */
export function Code({ text = "package shop", first = 1, current = 0 }: CodeProps) {
  return (
    <div style={block}>
      {text.split("\n").map((line, index) => {
        const here = first + index === current;
        return (
          <div
            key={index}
            style={{ display: "flex", height: 20, background: here ? "light-dark(#e9efff, #18212e)" : undefined }}
          >
            <span style={{ ...gutter, width: 42, color: here ? "var(--nyte-content-primary)" : "var(--nyte-content-tertiary)" }}>
              {first + index}
            </span>
            <span style={{ paddingLeft: 16 }}>
              <Line text={line} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

const ADDED = {
  row: "light-dark(#dcf1e6, #143625)",
  gutter: "light-dark(#e4f3eb, #152f22)",
  word: "light-dark(#bbe6d1, #104d2f)",
  number: "light-dark(#116d3e, #0acb74)",
  bar: "light-dark(#00ab56, #07ad5b)",
};
const REMOVED = {
  row: "light-dark(#fbe2e4, #471d21)",
  gutter: "light-dark(#fbe8e9, #3b1c1f)",
  word: "light-dark(#fcc7cc, #6c2127)",
  number: "light-dark(#a63536, #ff535a)",
  bar: "repeating-linear-gradient(light-dark(#ff3042, #ff3647) 0 10px, light-dark(#fcd3d6, #67272c) 10px 20px)",
};

/** Where two versions of a line differ: what is left between the start and the end they share. */
function between(line: string, other: string | undefined): readonly [number, number] {
  if (other === undefined) return [0, 0];
  let start = 0;
  while (start < line.length && line[start] === other[start]) start += 1;
  let end = 0;
  while (end < line.length - start && end < other.length - start && line.at(-1 - end) === other.at(-1 - end)) end += 1;
  return [start, line.length - end];
}

type PatchProps = {
  /** The hunks as git writes them, from the first @@. */
  patch?: string;
};

/** What an edit does to one file, unified. */
export function Patch({ patch = "@@ -1 +1 @@\n-before\n+after" }: PatchProps) {
  const lines = patch.split("\n");
  const at = { before: 0, after: 0 };
  return (
    <div style={block}>
      {lines.map((line, index) => {
        const hunk = /^@@ -(\d+)[^+]*\+(\d+)/u.exec(line);
        if (hunk !== null) {
          at.before = Number(hunk[1]);
          at.after = Number(hunk[2]);
          return index === 0 ? null : (
            <div key={index} style={{ height: 8, background: "var(--nyte-fill-tertiary)" }} />
          );
        }
        const sign = line[0];
        const text = line.slice(1);
        const look = sign === "+" ? ADDED : sign === "-" ? REMOVED : undefined;
        const number = sign === "-" ? at.before : at.after;
        if (sign !== "+") at.before += 1;
        if (sign !== "-") at.after += 1;
        const twin = sign === "-" ? lines[index + 1] : lines[index - 1];
        const paired = look !== undefined && twin?.startsWith(sign === "-" ? "+" : "-") === true;
        const [from, to] = between(text, paired ? twin.slice(1) : undefined);
        return (
          <div key={index} style={{ display: "flex", height: 20, background: look?.row }}>
            <span style={{ flex: "none", width: 3, background: look?.bar }} />
            <span style={{ ...gutter, width: 41, paddingRight: 8, background: look?.gutter, color: look?.number ?? "var(--nyte-content-tertiary)" }}>
              {number}
            </span>
            <span style={{ paddingLeft: 8 }}>
              <Line text={text} from={from} to={to} mark={look?.word} />
            </span>
          </div>
        );
      })}
    </div>
  );
}
