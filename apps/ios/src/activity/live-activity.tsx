import { Voltra } from "@use-voltra/ios";
import {
  isLiveActivityActive,
  startLiveActivity,
  stopLiveActivity,
  updateLiveActivity,
} from "@use-voltra/ios-client";
import type { SessionInfo } from "@nyte-ai/sdk";
import type { HostAddress } from "../computers/connection.ts";
import { liveRun } from "../chat/view-helpers.ts";
import { rowStatus, statusLabels } from "../inbox/sessions.ts";
import { themes } from "../ui/theme.ts";
import type { ColorScheme, Theme } from "../ui/theme.ts";
import { appLink, hostLink } from "./app-links.ts";

const ACTIVITY = "nyte-work";

const STALE_AFTER_MS = 2 * 60_000;

/** How often the foreground app renews the activity, well inside `STALE_AFTER_MS`. */
export const RENEW_MS = 60_000;

const ROWS = 2;

const PEEK = 76;

const LABEL = "primary";

const SECONDARY = "secondary";

const OFFLINE_GLYPH = "antenna.radiowaves.left.and.right.slash";

export type Work =
  | {
      readonly kind: "live";
      readonly working: readonly SessionInfo[];
      readonly attention: readonly SessionInfo[];
    }
  | { readonly kind: "offline" };

type Kind = "needsYou" | "working" | "offline";

interface Story {
  readonly kind: Kind;
  readonly headline: string;
  readonly compact: string;
  readonly rest: string;
  readonly chats: readonly SessionInfo[];
  readonly clock: number | undefined;
  readonly host: HostAddress | undefined;
  readonly staleAt: number | undefined;
}

let shown: { readonly url: string; readonly content: string; readonly renewal: number } | undefined;

let queue: Promise<void> = Promise.resolve();

/**
 * Brings the Lock Screen activity in line with `work` on `host`. `renewal` changes to push a fresh
 * stale date for content that didn't change. A dismissed activity stays dismissed until its content
 * changes, and being offline never starts one.
 */
export function showWork({
  work,
  host,
  scheme,
  renewal,
}: {
  work: Work;
  host: HostAddress;
  scheme: ColorScheme;
  renewal: number;
}): void {
  if (work.kind === "live" && work.working.length + work.attention.length === 0) {
    endWork();

    return;
  }

  const content = JSON.stringify([host.url, scheme, workKey(work)]);
  const previous = shown;

  if (previous?.content === content && previous.renewal === renewal) return;
  shown = { url: host.url, content, renewal };

  enqueue(async () => {
    const active = isLiveActivityActive(ACTIVITY);

    if (previous?.content === content && !active) return;
    const staleAt = work.kind === "live" ? Date.now() + STALE_AFTER_MS : undefined;
    const variants = workLiveActivityVariants({ work, host, scheme, staleAt });

    if (active && (previous?.url === host.url || work.kind === "offline")) {
      await updateLiveActivity(ACTIVITY, variants, { staleDate: staleAt });

      return;
    }

    if (work.kind === "offline") return;
    const lead = work.attention[0] ?? work.working[0];

    await startLiveActivity(variants, {
      activityName: ACTIVITY,
      deepLinkUrl: hostLink(host, lead === undefined ? "" : `chat/${lead.id}`),
      staleDate: staleAt,
    });
  });
}

function endWork(): void {
  shown = undefined;

  enqueue(async () => {
    if (isLiveActivityActive(ACTIVITY)) {
      await stopLiveActivity(ACTIVITY, { dismissalPolicy: "immediate" });
    }
  });
}

function enqueue(task: () => Promise<void>): void {
  queue = queue.then(task).catch(() => {
    shown = undefined;
  });
}

function workKey(work: Work): string {
  if (work.kind === "offline") return "offline";

  return [
    ...work.attention.map((session) => `attention:${sessionKey(session)}`),
    ...work.working.map((session) => `working:${sessionKey(session)}`),
  ].join(",");
}

function sessionKey(session: SessionInfo): string {
  return `${session.id}:${chatTitle(session)}:${rowStatus(session)}:${String(liveRun(session)?.startedAt)}`;
}

export function workLiveActivityVariants({
  work,
  host,
  scheme,
  staleAt,
}: {
  work: Work;
  host: HostAddress | undefined;
  scheme: ColorScheme;
  staleAt: number | undefined;
}) {
  const story = tellStory(work, host, staleAt);
  const island = themes.dark;
  const lock = themes[scheme];

  return {
    lockScreen: (
      <Voltra.VStack style={{ padding: 16, gap: 10, alignItems: "flex-start" }}>
        <Headline story={story} theme={lock} />
        <Chats story={story} theme={lock} />
      </Voltra.VStack>
    ),
    island: {
      minimal: <Glyph kind={story.kind} theme={island} />,
      compact: {
        leading: <Glyph kind={story.kind} theme={island} />,
        trailing:
          story.clock === undefined ? (
            <Voltra.Text style={{ color: accent(story.kind, island), fontWeight: "600" }}>
              {story.compact}
            </Voltra.Text>
          ) : (
            <Clock startAt={story.clock} stopAt={story.staleAt} color={island.working} />
          ),
      },
      expanded: {
        leading: <Headline story={story} theme={island} trailing={false} />,
        trailing: <Rest story={story} theme={island} />,
        bottom: <Chats story={story} theme={island} />,
      },
    },
  };
}

function tellStory(work: Work, host: HostAddress | undefined, staleAt: number | undefined): Story {
  if (work.kind === "offline") {
    return {
      kind: "offline",
      headline: "Not connected",
      compact: "Offline",
      rest: host?.name ?? "",
      chats: [],
      clock: undefined,
      host,
      staleAt,
    };
  }

  const { working, attention } = work;

  if (attention.length > 0) {
    return {
      kind: "needsYou",
      headline: attention.length === 1 ? "1 needs you" : `${String(attention.length)} need you`,
      compact: String(attention.length),
      rest: [more(attention.length), working.length > 0 ? `+${String(working.length)} working` : ""]
        .filter((part) => part !== "")
        .join(" \u00B7 "),
      chats: attention.slice(0, ROWS),
      clock: undefined,
      host,
      staleAt,
    };
  }

  const [first] = working;
  const solo = working.length === 1 && first !== undefined ? liveRun(first)?.startedAt : undefined;

  return {
    kind: "working",
    headline: working.length === 1 ? "Working" : `${String(working.length)} working`,
    compact: String(working.length),
    rest: more(working.length),
    chats: working.slice(0, ROWS),
    clock: solo,
    host,
    staleAt,
  };
}

function more(count: number): string {
  return count > ROWS ? `+${String(count - ROWS)} more` : "";
}

function accent(kind: Kind, theme: Theme): string {
  if (kind === "offline") return theme.secondaryLabel;

  return kind === "needsYou" ? theme.needsYou : theme.working;
}

function chatLink(story: Story, session: SessionInfo): string {
  const path = `chat/${session.id}`;

  return story.host === undefined ? appLink(path) : hostLink(story.host, path);
}

function Headline({
  story,
  theme,
  trailing = true,
}: {
  story: Story;
  theme: Theme;
  trailing?: boolean;
}) {
  return (
    <Voltra.HStack style={{ gap: 6, alignItems: "center" }}>
      <Glyph kind={story.kind} theme={theme} />
      <Voltra.Text
        style={{ color: accent(story.kind, theme), fontSize: 15, fontWeight: "600" }}
        numberOfLines={1}
      >
        {story.headline}
      </Voltra.Text>
      {trailing ? <Voltra.Spacer /> : null}
      {trailing ? <Rest story={story} theme={theme} /> : null}
    </Voltra.HStack>
  );
}

function Rest({ story, theme }: { story: Story; theme: Theme }) {
  if (story.clock !== undefined) {
    return <Clock startAt={story.clock} stopAt={story.staleAt} color={theme.working} />;
  }

  return (
    <Voltra.Text style={{ color: SECONDARY, fontSize: 13 }} numberOfLines={1}>
      {story.rest}
    </Voltra.Text>
  );
}

function Chats({ story, theme }: { story: Story; theme: Theme }) {
  const [only] = story.chats;

  if (story.kind === "offline") {
    return (
      <Voltra.Text style={{ color: SECONDARY, fontSize: 15 }} numberOfLines={2}>
        Open Nyte to see your agents.
      </Voltra.Text>
    );
  }

  if (story.chats.length === 1 && only !== undefined) {
    return (
      <Voltra.Link destination={chatLink(story, only)}>
        <Voltra.HStack style={{ gap: 12, alignItems: "flex-end" }}>
          <Voltra.VStack style={{ gap: 2, alignItems: "flex-start", flex: 1 }}>
            <Voltra.Text
              style={{ color: LABEL, fontSize: 17, fontWeight: "600" }}
              numberOfLines={1}
            >
              {chatTitle(only)}
            </Voltra.Text>
            <Detail story={story} session={only} size={15} />
          </Voltra.VStack>
          <Moon size={PEEK} color={accent(story.kind, theme)} />
        </Voltra.HStack>
      </Voltra.Link>
    );
  }

  return (
    <Voltra.VStack style={{ gap: 8, alignItems: "flex-start" }}>
      {story.chats.map((session) => {
        const run = story.kind === "working" ? liveRun(session) : undefined;

        return (
          <Voltra.Link key={session.id} destination={chatLink(story, session)}>
            <Voltra.HStack style={{ gap: 8, alignItems: "flex-start" }}>
              <Voltra.VStack style={{ gap: 0, alignItems: "flex-start", flex: 1 }}>
                <Voltra.Text
                  style={{ color: LABEL, fontSize: 15, fontWeight: "600" }}
                  numberOfLines={1}
                >
                  {chatTitle(session)}
                </Voltra.Text>
                <Detail story={story} session={session} size={13} />
              </Voltra.VStack>
              {run === undefined ? null : (
                <Clock startAt={run.startedAt} stopAt={story.staleAt} color={theme.working} />
              )}
            </Voltra.HStack>
          </Voltra.Link>
        );
      })}
    </Voltra.VStack>
  );
}

function Detail({ story, session, size }: { story: Story; session: SessionInfo; size: number }) {
  const status = rowStatus(session);
  const said = story.kind === "needsYou" ? statusLabels.waiting : statusLabels.working;

  if (status === said) return null;

  return (
    <Voltra.Text style={{ color: SECONDARY, fontSize: size }} numberOfLines={1}>
      {status}
    </Voltra.Text>
  );
}

function chatTitle(session: SessionInfo): string {
  return session.name || "New chat";
}

function Clock({
  startAt,
  stopAt,
  color,
}: {
  startAt: number;
  stopAt: number | undefined;
  color: string;
}) {
  return (
    <Voltra.Timer
      startAtMs={startAt}
      endAtMs={stopAt}
      direction="up"
      textStyle="timer"
      textTemplates={STALE_CLOCK}
      style={{ color, fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] }}
    />
  );
}

const STALE_CLOCK = JSON.stringify({ completed: "Not live" });

function Glyph({ kind, theme }: { kind: Kind; theme: Theme }) {
  if (kind === "offline") {
    return <Voltra.Symbol name={OFFLINE_GLYPH} tintColor={theme.secondaryLabel} size={16} />;
  }

  if (kind === "needsYou") {
    return <Voltra.Symbol name="hand.raised.fill" tintColor={theme.needsYou} size={16} />;
  }

  return <Moon size={16} color={theme.working} />;
}

function Moon({ size, color }: { size: number; color: string }) {
  const cell = (size * 2) / 16;
  const gap = size / 16;

  return (
    <Voltra.VStack style={{ gap, padding: gap, width: size, height: size }}>
      {MOON.map((row, index) => (
        <Voltra.HStack key={index} style={{ gap }}>
          {row.map((spot, column) => (
            <Voltra.View
              key={column}
              style={{
                width: cell,
                height: cell,
                borderRadius: cell / 6,
                backgroundColor: spot === "lit" ? color : spot === "disc" ? `${color}38` : "clear",
              }}
            />
          ))}
        </Voltra.HStack>
      ))}
    </Voltra.VStack>
  );
}

const MOON = [
  ["none", "disc", "lit", "lit", "none"],
  ["disc", "lit", "disc", "lit", "lit"],
  ["disc", "disc", "lit", "lit", "lit"],
  ["disc", "disc", "disc", "lit", "disc"],
  ["none", "disc", "lit", "disc", "none"],
] as const;
