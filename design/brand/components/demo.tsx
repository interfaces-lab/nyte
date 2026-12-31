// The brand page's hero demo: a Nyte window built from the shipped NDS controls. It answers clicks and typing.
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import * as built from "../../nds/kit/out/primitives.js";

type ChatName = "webhooks" | "tests" | "notes";

interface Turn {
  from: "you" | "agent";
  says: string;
}

interface Chat {
  title: string;
  turns: readonly Turn[];
  working: boolean;
  replying: boolean;
}

const CHATS: Record<ChatName, Chat> = {
  webhooks: {
    title: "Fix duplicate webhooks",
    working: true,
    replying: false,
    turns: [
      { from: "you", says: "Stripe sends some webhooks twice, and we charge twice. Find out why." },
      {
        from: "agent",
        says: "The handler answers Stripe after the charge, so a slow charge times out and Stripe sends the event again. I’ll keep each event’s ID and skip one we have seen.",
      },
    ],
  },
  tests: {
    title: "Test the webhook fix",
    working: false,
    replying: false,
    turns: [
      { from: "you", says: "Write a test that sends one event twice." },
      {
        from: "agent",
        says: "Added a test to webhooks_test.go. It sends the same event twice and checks that there is one charge. It passes.",
      },
    ],
  },
  notes: {
    title: "Draft the release notes",
    working: false,
    replying: false,
    turns: [
      { from: "you", says: "Draft the notes for 0.6 from the merged pull requests." },
      {
        from: "agent",
        says: "Seven entries under Desktop and Server in CHANGELOG.md. Two need your words: the new sidebar and the usage page.",
      },
    ],
  },
};

const ORDER: readonly ChatName[] = ["webhooks", "tests", "notes"];

const REPLY = "Done. The change is on main, ready to review in Changes.";

const REPLY_AFTER = 2400;

export interface NdsDemoProps {
  /** The chat open when the page loads. */
  chat?: ChatName;
  appearance?: "light" | "dark";
}

/** A Nyte window in NDS: pick a chat, send a message, stop the agent, switch to dark. */
export function NdsDemo({ chat = "webhooks", appearance = "light" }: NdsDemoProps) {
  return <Window key={`${chat} ${appearance}`} first={chat} dark={appearance === "dark"} />;
}

function Window({ first, dark: startsDark }: { readonly first: ChatName; readonly dark: boolean }) {
  const [chats, setChats] = useState(CHATS);
  const [open, setOpen] = useState(first);
  const [dark, setDark] = useState(startsDark);
  const composer = useRef<HTMLDivElement>(null);

  const replying = ORDER.filter((name) => chats[name].replying);
  useEffect(() => {
    if (replying.length === 0) return;
    const timer = setTimeout(() => {
      setChats((now) => {
        const next = { ...now };
        for (const name of replying) {
          next[name] = { ...now[name], working: false, replying: false, turns: [...now[name].turns, { from: "agent", says: REPLY }] };
        }
        return next;
      });
    }, REPLY_AFTER);
    return () => clearTimeout(timer);
  }, [replying.join(" ")]);

  const update = (change: (chat: Chat) => Chat) => setChats((now) => ({ ...now, [open]: change(now[open]) }));

  const send = () => {
    const field = composer.current?.querySelector("textarea");
    const says = field?.value.trim() ?? "";
    if (field === null || field === undefined || says === "") return;
    field.value = "";
    update((chat) => ({ ...chat, working: true, replying: true, turns: [...chat.turns, { from: "you", says }] }));
  };

  const stop = () => update((chat) => ({ ...chat, working: false, replying: false }));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    send();
  };

  const shown = chats[open];
  return (
    <div style={{ ...frame, colorScheme: dark ? "dark" : "light" }}>
      <aside style={sidebar}>
        <TrafficLights />
        <div style={{ marginTop: 14 }}>
          <built.Row label="New chat" icon="new-chat" />
        </div>
        <div style={folder}>webhooks-api</div>
        {ORDER.map((name) => (
          <div key={name} style={name === open ? selectedRow : row} onClick={() => setOpen(name)}>
            <built.Row label={chats[name].title} icon="bubble" />
            {chats[name].working && (
              <span style={rowEnd}>
                <built.Spinner />
              </span>
            )}
          </div>
        ))}
      </aside>

      <main style={main}>
        <header style={header}>
          <span style={{ fontWeight: "var(--nyte-font-weight-medium)" }}>{shown.title}</span>
          <div style={appearanceToggle} onClick={() => setDark(!dark)}>
            <built.Icon name="moon" size="sm" color="var(--nyte-content-secondary)" />
            <span style={{ color: "var(--nyte-content-secondary)" }}>Dark</span>
            <built.Switch checked={dark} />
          </div>
        </header>

        <div style={transcript}>
          {shown.turns.map((turn, index) =>
            turn.from === "you" ? <YourTurn key={index}>{turn.says}</YourTurn> : <p key={index} style={agentTurn}>{turn.says}</p>,
          )}
          {shown.working && (
            <div style={working}>
              <built.Spinner />
              Working
            </div>
          )}
        </div>

        <div ref={composer} style={composerBox} onKeyDown={onKeyDown}>
          <div style={{ height: 56 }}>
            <built.Textarea placeholder="Ask for a change" rows={2} variant="ghost" />
          </div>
          <div style={composerFoot}>
            <div style={{ display: "inline-flex" }}>
              <built.ContextChip label="main" />
            </div>
            <div onClick={shown.working ? stop : send}>
              {shown.working ? (
                <built.IconButton label="Stop" icon="square" size="sm" variant="solid" pill />
              ) : (
                <built.IconButton label="Send" icon="arrow-up" size="sm" variant="solid" tone="primary" pill />
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

function TrafficLights() {
  return (
    <div style={{ display: "flex", gap: 8, padding: "4px 6px" }}>
      {LIGHTS.map((color) => (
        <span key={color} style={{ width: 12, height: 12, borderRadius: 6, background: color }} />
      ))}
    </div>
  );
}

const LIGHTS = ["oklch(69.5% 0.19 27)", "oklch(83% 0.16 85)", "oklch(74% 0.2 144)"] as const;

function YourTurn({ children }: { readonly children: ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "flex-end" }}>
      <p style={yourTurn}>{children}</p>
    </div>
  );
}

const frame = {
  display: "grid",
  gridTemplateColumns: "224px minmax(0, 1fr)",
  gridTemplateRows: "minmax(0, 1fr)",
  width: "100%",
  height: "100%",
  overflow: "hidden",
  background: "var(--nyte-bg-base)",
  color: "var(--nyte-content-primary)",
  fontFamily: "var(--nyte-font-family-sans)",
  fontSize: "var(--nyte-font-size-base)",
  lineHeight: "var(--nyte-line-height-base)",
} as const;

const sidebar = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: 10,
  background: "var(--nyte-bg-chrome)",
  borderRight: "var(--nyte-hairline-width) solid var(--nyte-stroke-quaternary)",
} as const;

const folder = {
  padding: "14px 8px 4px",
  fontSize: "var(--nyte-font-size-sm)",
  color: "var(--nyte-content-tertiary)",
} as const;

const row = { position: "relative", borderRadius: "var(--nyte-row-radius)" } as const;

const selectedRow = { ...row, background: "var(--nyte-fill-secondary)" } as const;

const rowEnd = {
  position: "absolute",
  right: 8,
  top: "50%",
  transform: "translateY(-50%)",
  display: "inline-flex",
  color: "var(--nyte-content-secondary)",
  pointerEvents: "none",
} as const;

const main = { display: "flex", flexDirection: "column", minWidth: 0 } as const;

const header = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  height: 48,
  padding: "0 16px",
  borderBottom: "var(--nyte-hairline-width) solid var(--nyte-stroke-quaternary)",
} as const;

const appearanceToggle = { display: "flex", alignItems: "center", gap: 8, cursor: "default" } as const;

const transcript = {
  display: "flex",
  flexDirection: "column",
  gap: 16,
  flex: 1,
  minHeight: 0,
  overflow: "auto",
  padding: "20px 24px",
  lineHeight: "var(--nyte-line-height-prose)",
} as const;

const yourTurn = {
  maxWidth: "78%",
  margin: 0,
  padding: "8px 12px",
  borderRadius: 14,
  background: "var(--nyte-bg-muted)",
} as const;

const agentTurn = { maxWidth: "88%", margin: 0 } as const;

const working = { display: "flex", alignItems: "center", gap: 8, color: "var(--nyte-content-tertiary)" } as const;

const composerBox = {
  flexShrink: 0,
  margin: "0 16px 16px",
  padding: 6,
  borderRadius: 16,
  border: "var(--nyte-hairline-width) solid var(--nyte-stroke-tertiary)",
  background: "var(--nyte-bg-elevated)",
  boxShadow: "var(--nyte-shadow-sm)",
} as const;

const composerFoot = { display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 4 } as const;
