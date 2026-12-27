// Setup as two short lines. The words after each are out of focus, and clicking its pill brings them in.
import type { ReactNode } from "react";
import * as built from "../../../nds/kit/out/primitives.js";
import { ALL, FOLDERS } from "../kit/story.mjs";
import { LOOKS } from "../kit/out/looks.js";

interface SentenceProps {
  /** The line that is open. Opening one closes the other. */
  open?: "" | "chats" | "look";
  /**
   * How much of the open line has come into focus, for the frames between.
   * @elyx_range {min: 0, max: 1, step: 0.05}
   */
  reveal?: number;
  /** The days are open to change. */
  choosingDays?: boolean;
  /** Every folder is named, not only the first three. */
  allFolders?: boolean;
  days?: 7 | 14 | 30;
  /** Folders left out, with a comma between each two. */
  without?: string;
  /** An agent is ready to use. */
  agent?: boolean;
  look?: "nyte" | "linear" | "vercel" | "claude" | "vesper";
  mode?: "macOS" | "light" | "dark";
}

const SIZE = 40;
const LINE = 68;
const DAYS = [7, 14, 30] as const;
const NAMES = { linear: "Linear", vercel: "Vercel", nyte: "Nyte", claude: "Claude", vesper: "Vesper" };

export function Sentence({ open = "", reveal = 1, choosingDays = false, allFolders = false, days = 30, without = "", agent = true, look = "nyte", mode = "macOS" }: SentenceProps) {
  const left = new Set(without.split(",").map((one) => one.trim()));
  const recent = ALL.filter((chat) => chat.days < days);
  const count = recent.filter((chat) => !left.has(chat.folder)).length;

  const pill = (says: ReactNode, state: "on" | "off" | "open" = "on") => (
    <span
      style={{
        display: "inline-flex", alignItems: "center", gap: 10, height: 50, lineHeight: "46px", padding: "0 18px", borderRadius: 25, boxSizing: "border-box", whiteSpace: "nowrap",
        border: `1.5px solid ${state === "off" ? "var(--nyte-stroke-tertiary)" : state === "open" ? "var(--nyte-accent-80)" : "var(--nyte-content-tertiary)"}`,
        color: state === "off" ? "var(--nyte-content-tertiary)" : "var(--nyte-content-primary)",
      }}
    >
      {says}
    </span>
  );
  /** A pill with the comma or stop that follows it. */
  const ended = (drawn: ReactNode, mark: string) => <span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>{drawn}{mark}</span>;
  const claude = <><built.Icon name="provider-claude-code" size="lg" />Claude Code</>;
  const codex = <><built.Icon name="provider-openai-codex" size="lg" />Codex</>;

  const named = allFolders ? FOLDERS : FOLDERS.slice(0, 3);
  const folders = named.map((folder, index) => {
    const drawn = pill(
      <>{folder.name}<span style={{ fontSize: 20, color: "var(--nyte-content-tertiary)" }}>{recent.filter((chat) => chat.folder === folder.name).length}</span></>,
      left.has(folder.name) ? "off" : "on",
    );
    const last = index === named.length - 1;
    return <span key={folder.name} style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>{last && allFolders && <span>and</span>}{ended(drawn, last ? (allFolders ? "." : "") : index === named.length - 2 && allFolders ? "" : ",")}</span>;
  });

  const lines: { key: string; words: ReactNode[] }[] = [];
  if (!agent) {
    lines.push({ key: "agent", words: ["Sign in to", pill(claude), "or", ended(pill(codex), ",")] }, { key: "agent", words: ["or add", ended(pill("an API key"), ".")] });
  } else if (open === "chats") {
    const back = choosingDays ? ["going back", ...DAYS.map((one) => pill(one, one === days ? "on" : "off")), "days,"] : ["going back", ended(pill(`${String(days)} days`), ",")];
    lines.push(
      { key: "chats", words: ["Bring in", pill(`${String(count)} chats`, "open"), "from", pill(claude), "and", ended(pill(codex), ",")] },
      { key: "chats", words: back },
      { key: "chats", words: ["in", ...folders.slice(0, 3), ...(allFolders ? [] : ["and", ended(pill(`${String(FOLDERS.length - 3)} more`), ".")])] },
    );
    if (allFolders) lines.push({ key: "chats", words: folders.slice(3) });
  } else {
    lines.push({ key: "chats", words: ["Bring in", pill(`${String(count)} chats`), <Hint key="hint">from Claude Code and Codex</Hint>] });
  }

  if (open === "look") {
    const others = Object.entries(NAMES).filter(([key]) => key !== look).map(([, name]) => pill(name, "off"));
    const modes = [["macOS", "follow macOS"], ["light", "stay light"], ["dark", "stay dark"]].map(([key, name]) => pill(name, key === mode ? "on" : "off"));
    lines.push({ key: "look", words: ["Open in", pill(NAMES[look], "open"), "or", ...others] }, { key: "look", words: ["and", ...modes] });
  } else {
    lines.push({ key: "look", words: ["Open in", pill(NAMES[look]), <Hint key="hint">{mode === "macOS" ? "and follow macOS" : `and stay ${mode}`}</Hint>] });
  }

  const hidden = lines.flatMap((line, row) => (line.key === open ? line.words.map((_, index) => `${String(row)}-${String(index)}`) : [])).slice(2);
  return (
    <div style={{ ...LOOKS[look], width: 1080, fontFamily: "Inter", fontSize: SIZE, lineHeight: `${String(LINE)}px`, letterSpacing: "-0.03em", color: "var(--nyte-content-primary)" }}>
      {lines.map((line, row) => (
        <div key={row} style={{ display: "flex", alignItems: "center", gap: 12, height: LINE, whiteSpace: "nowrap", marginTop: row > 0 && lines[row - 1].key !== line.key ? 28 : 0 }}>
          {line.words.map((word, index) => {
            const turn = hidden.indexOf(`${String(row)}-${String(index)}`);
            const seen = turn === -1 ? 1 : Math.min(1, Math.max(0, reveal * (hidden.length + 4) - turn) / 4);
            return <span key={index} style={{ display: "inline-flex", alignItems: "center", opacity: 0.25 + 0.75 * seen, filter: seen < 1 ? `blur(${String(8 * (1 - seen))}px)` : undefined }}>{word}</span>;
          })}
        </div>
      ))}
    </div>
  );
}

function Hint({ children }: { readonly children: ReactNode }) {
  return <span style={{ color: "var(--nyte-content-tertiary)", opacity: 0.55, filter: "blur(7px)" }}>{children}</span>;
}
