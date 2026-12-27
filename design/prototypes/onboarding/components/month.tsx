// Thirty days of chats, set as a page: a line a day, each chat by its own title. A chat that isn't coming in is faint.
import { AGENTS, ALL, NOW } from "../kit/story.mjs";
import { LOOKS } from "../kit/out/looks.js";

interface MonthProps {
  /**
   * How far back it brings chats in from.
   * @elyx_range {min: 1, max: 30, step: 1}
   */
  days?: number;
  /** Folders left out, with a comma between each two. */
  without?: string;
  claude?: boolean;
  codex?: boolean;
  /** A chat under the pointer, by its title. */
  hovered?: string;
  look?: "nyte" | "linear" | "vercel" | "claude" | "vesper";
}

const DAY = 86_400_000;
const LINE = 20;
const dated = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

export function Month({ days = 30, without = "", claude = true, codex = true, hovered = "", look = "vesper" }: MonthProps) {
  const left = new Set(without.split(",").map((one) => one.trim()));
  const on = { [AGENTS[0].id]: claude, [AGENTS[1].id]: codex };
  const rows = [...Map.groupBy(ALL.toSorted((one, other) => one.days - other.days), (chat) => Math.floor(chat.days))];

  return (
    <div style={{ ...LOOKS[look], width: 1040, fontFamily: "Inter", fontSize: 13, lineHeight: `${LINE}px`, color: "var(--nyte-content-primary)" }}>
      {rows.map(([day, chats], index) => {
        const inside = day < days;
        const last = inside && (rows[index + 1]?.[0] ?? 99) >= days;
        return (
          <div key={day} style={{ position: "relative", display: "flex", height: LINE, marginBottom: last ? 27 : 0 }}>
            <span style={{ width: 88, flexShrink: 0, fontVariantNumeric: "tabular-nums", color: inside ? "var(--nyte-content-tertiary)" : "var(--nyte-content-disabled)" }}>
              {day === 0 ? "Today" : dated.format(NOW - day * DAY)}
            </span>
            {chats.map((chat) => {
              const comes = inside && on[chat.agent] && !left.has(chat.folder);
              return (
                <span key={chat.title} style={{ marginRight: 26, whiteSpace: "nowrap", fontWeight: chat.title === hovered ? 600 : 400, color: comes ? "var(--nyte-content-primary)" : "var(--nyte-content-disabled)" }}>
                  {chat.title}
                  <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 400, color: comes ? "var(--nyte-content-tertiary)" : "var(--nyte-content-disabled)" }}>{chat.folder}</span>
                </span>
              );
            })}
            {last && days < 30 && <span style={{ position: "absolute", left: 0, top: LINE + 12, width: 1040, height: 2, borderRadius: 1, backgroundColor: "var(--nyte-content-primary)" }} />}
          </div>
        );
      })}
    </div>
  );
}
