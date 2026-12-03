import { Voltra } from "@use-voltra/ios";
import { useLiveActivity } from "@use-voltra/ios-client";
import { resolveScheme } from "expo-linking";
import { useEffect } from "react";
import { useColorScheme } from "react-native";
import type { SessionInfo } from "@nyte-ai/sdk";
import { liveRun } from "../chat/view-helpers.ts";
import { rowStatus, statusLabels } from "../inbox/sessions.ts";
import { themes } from "../ui/theme.ts";
import type { ColorScheme, Theme } from "../ui/theme.ts";

const ROWS = 2;

const PEEK = 76;

const LABEL = "primary";

const SECONDARY = "secondary";

type Kind = "needsYou" | "working";

interface Story {
  readonly kind: Kind;
  readonly headline: string;
  readonly compact: string;
  readonly rest: string;
  readonly chats: readonly SessionInfo[];
  readonly clock: number | undefined;
}

export function appLink(path: string): string {
  return `${resolveScheme({})}://${path}`;
}

export function workLiveActivityVariants(
  working: readonly SessionInfo[],
  attention: readonly SessionInfo[],
  scheme: ColorScheme,
) {
  const story = tellStory(working, attention);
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
            <Clock startAt={story.clock} color={island.working} />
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

export function useWorkLiveActivitySync(
  working: readonly SessionInfo[],
  attention: readonly SessionInfo[],
) {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const variants = workLiveActivityVariants(working, attention, scheme);
  const lead = attention[0] ?? working[0];

  const activity = useLiveActivity(variants, {
    activityName: "nyte-work",
    deepLinkUrl: appLink(lead === undefined ? "" : `chat/${lead.id}`),
  });

  const { start, update, end, isActive: liveActive } = activity;
  const live = working.length + attention.length;
  const activeKey = [...attention, ...working]
    .map((session) => `${session.id}:${chatTitle(session)}:${rowStatus(session)}`)
    .join(",");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- starts, updates and ends the native Live Activity
  useEffect(() => {
    if (live === 0) {
      if (liveActive) void end().catch(() => undefined);

      return;
    }

    if (liveActive) void update().catch(() => undefined);
    else void start().catch(() => undefined);
  }, [live, activeKey, scheme, liveActive, start, update, end]);

  return activity;
}

function tellStory(working: readonly SessionInfo[], attention: readonly SessionInfo[]): Story {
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
  };
}

function more(count: number): string {
  return count > ROWS ? `+${String(count - ROWS)} more` : "";
}

function accent(kind: Kind, theme: Theme): string {
  return kind === "needsYou" ? theme.needsYou : theme.working;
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
  if (story.clock !== undefined) return <Clock startAt={story.clock} color={theme.working} />;

  return (
    <Voltra.Text style={{ color: SECONDARY, fontSize: 13 }} numberOfLines={1}>
      {story.rest}
    </Voltra.Text>
  );
}

function Chats({ story, theme }: { story: Story; theme: Theme }) {
  const [only] = story.chats;

  if (story.chats.length === 1 && only !== undefined) {
    return (
      <Voltra.Link destination={appLink(`chat/${only.id}`)}>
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
          <Voltra.Link key={session.id} destination={appLink(`chat/${session.id}`)}>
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
              {run === undefined ? null : <Clock startAt={run.startedAt} color={theme.working} />}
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

function Clock({ startAt, color }: { startAt: number; color: string }) {
  return (
    <Voltra.Timer
      startAtMs={startAt}
      direction="up"
      textStyle="timer"
      style={{ color, fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] }}
    />
  );
}

function Glyph({ kind, theme }: { kind: Kind; theme: Theme }) {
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
