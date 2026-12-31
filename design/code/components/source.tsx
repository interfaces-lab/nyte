import type { CSSProperties, ReactNode } from "react";

const INK = {
  plain: "light-dark(oklch(14.479% 0 0), oklch(98.51% 0 0))",
  comment: "light-dark(oklch(47.119% 0 0), oklch(77.627% 0 0))",
  text: "light-dark(oklch(45.636% 0.12607 148.018), oklch(75.883% 0.16329 147.343))",
  number: "light-dark(oklch(46.484% 0.08278 223.033), oklch(80.155% 0.10758 224.603))",
  keyword: "light-dark(oklch(49.412% 0.17639 8.095), oklch(79.188% 0.12506 7.175))",
  call: "light-dark(oklch(49.322% 0.21378 290.837), oklch(78.645% 0.11955 296.691))",
  type: "light-dark(oklch(49.651% 0.20117 319.909), oklch(79.049% 0.13289 319.639))",
  name: "light-dark(oklch(47.83% 0.10679 54.604), oklch(79.416% 0.14107 57.548))",
  operator: "light-dark(oklch(46.433% 0.08687 223.947), oklch(76.737% 0.12796 224.604))",
  punctuation: "light-dark(oklch(47.119% 0 0), oklch(77.627% 0 0))",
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
            style={{ display: "flex", height: 20, background: here ? "light-dark(oklch(95.231% 0.02248 269.444), oklch(24.544% 0.02816 257.525))" : undefined }}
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
  row: "light-dark(oklch(93.962% 0.02654 163.183), oklch(30.187% 0.05074 159.337))",
  gutter: "light-dark(oklch(95.077% 0.01906 162.93), oklch(27.98% 0.04056 160.41))",
  word: "light-dark(oklch(88.866% 0.05315 164.05), oklch(37.378% 0.07983 156.908))",
  number: "light-dark(oklch(47.226% 0.11107 154.593), oklch(73.996% 0.18314 154.538))",
  bar: "light-dark(oklch(64.9% 0.17168 151.749), oklch(65.569% 0.16899 152.575))",
};
const REMOVED = {
  row: "light-dark(oklch(93.363% 0.02761 12.127), oklch(29.349% 0.06443 16.02))",
  gutter: "light-dark(oklch(94.644% 0.02077 13.862), oklch(27.092% 0.04868 14.706))",
  word: "light-dark(oklch(87.769% 0.06071 12.043), oklch(36.671% 0.10636 19.547))",
  number: "light-dark(oklch(49.587% 0.14862 23.872), oklch(68.091% 0.20772 22.387))",
  bar: "repeating-linear-gradient(light-dark(oklch(64.862% 0.23739 23.306), oklch(65.315% 0.23317 22.794)) 0 10px, light-dark(oklch(90.249% 0.04619 13.067), oklch(36.744% 0.09216 18.136)) 10px 20px)",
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
