import { Voltra } from "@use-voltra/ios";
import type { SessionInfo } from "@nyte-ai/sdk";
import { liveRun } from "../chat/view-helpers.ts";
import { rowStatus, statusLabels } from "../inbox/sessions.ts";
import { themes } from "../ui/theme.ts";
import type { ColorScheme, Theme } from "../ui/theme.ts";
import { appLink, hostLink } from "./app-links.ts";
import { chatTitle } from "./activity-story.ts";
import type { Story, StoryKind } from "./activity-story.ts";

const ACTIVITY_TYPE = {
  title: 17,
  row: 15,
  detail: 13,
  glyph: 16,
  moon: 76,
} as const;

const ACTIVITY_SPACE = { padding: 16, lines: 10, rows: 8, row: 12, glyph: 6, text: 2 } as const;

const LABEL = "primary";

const SECONDARY = "secondary";

const STALE_CLOCK = JSON.stringify({ completed: "Not live" });

const MOON = [
  ["none", "disc", "lit", "lit", "none"],
  ["disc", "lit", "disc", "lit", "lit"],
  ["disc", "disc", "lit", "lit", "lit"],
  ["disc", "disc", "disc", "lit", "disc"],
  ["none", "disc", "lit", "disc", "none"],
] as const;

/** The Lock Screen and Dynamic Island views of `story`. The island is always dark. */
export function activityVariants({ story, scheme }: { story: Story; scheme: ColorScheme }) {
  const island = themes.dark;
  const lock = themes[scheme];

  return {
    lockScreen: (
      <Voltra.VStack
        style={{
          padding: ACTIVITY_SPACE.padding,
          gap: ACTIVITY_SPACE.lines,
          alignItems: "flex-start",
        }}
      >
        <Headline story={story} theme={lock} />
        <ChatRows story={story} theme={lock} />
      </Voltra.VStack>
    ),
    island: {
      minimal: <StoryGlyph kind={story.kind} theme={island} />,
      compact: {
        leading: <StoryGlyph kind={story.kind} theme={island} />,
        trailing:
          story.clock === undefined ? (
            <Voltra.Text style={{ color: accent(story.kind, island), fontWeight: "600" }}>
              {story.compact}
            </Voltra.Text>
          ) : (
            <Clock startAt={story.clock} stopAt={story.staleAt} color={island.link} />
          ),
      },
      expanded: {
        leading: <Headline story={story} theme={island} trailing={false} />,
        trailing: <HeadlineTrailing story={story} theme={island} />,
        bottom: <ChatRows story={story} theme={island} />,
      },
    },
  };
}

function accent(kind: StoryKind, theme: Theme): string {
  return kind === "needsYou" ? theme.needsYou : theme.link;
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
    <Voltra.HStack style={{ gap: ACTIVITY_SPACE.glyph, alignItems: "center" }}>
      <StoryGlyph kind={story.kind} theme={theme} />
      <Voltra.Text
        style={{ color: accent(story.kind, theme), fontSize: ACTIVITY_TYPE.row, fontWeight: "600" }}
        numberOfLines={1}
      >
        {story.headline}
      </Voltra.Text>
      {trailing ? <Voltra.Spacer /> : null}
      {trailing ? <HeadlineTrailing story={story} theme={theme} /> : null}
    </Voltra.HStack>
  );
}

function HeadlineTrailing({ story, theme }: { story: Story; theme: Theme }) {
  if (story.clock !== undefined) {
    return <Clock startAt={story.clock} stopAt={story.staleAt} color={theme.link} />;
  }

  return (
    <Voltra.Text style={{ color: SECONDARY, fontSize: ACTIVITY_TYPE.detail }} numberOfLines={1}>
      {story.rest}
    </Voltra.Text>
  );
}

function ChatRows({ story, theme }: { story: Story; theme: Theme }) {
  const only = story.chats.length === 1 ? story.chats[0] : undefined;

  if (only !== undefined) {
    return (
      <Voltra.Link destination={chatLink(story, only)}>
        <Voltra.HStack style={{ gap: ACTIVITY_SPACE.row, alignItems: "flex-end" }}>
          <Voltra.VStack style={{ gap: ACTIVITY_SPACE.text, alignItems: "flex-start", flex: 1 }}>
            <Voltra.Text
              style={{ color: LABEL, fontSize: ACTIVITY_TYPE.title, fontWeight: "600" }}
              numberOfLines={1}
            >
              {chatTitle(only)}
            </Voltra.Text>
            <ChatStatus story={story} session={only} size={ACTIVITY_TYPE.row} />
          </Voltra.VStack>
          <Moon size={ACTIVITY_TYPE.moon} color={accent(story.kind, theme)} />
        </Voltra.HStack>
      </Voltra.Link>
    );
  }

  return (
    <Voltra.VStack style={{ gap: ACTIVITY_SPACE.rows, alignItems: "flex-start" }}>
      {story.chats.map((session) => {
        const run = story.kind === "working" ? liveRun(session) : undefined;

        return (
          <Voltra.Link key={session.id} destination={chatLink(story, session)}>
            <Voltra.HStack style={{ gap: ACTIVITY_SPACE.rows, alignItems: "flex-start" }}>
              <Voltra.VStack style={{ gap: 0, alignItems: "flex-start", flex: 1 }}>
                <Voltra.Text
                  style={{ color: LABEL, fontSize: ACTIVITY_TYPE.row, fontWeight: "600" }}
                  numberOfLines={1}
                >
                  {chatTitle(session)}
                </Voltra.Text>
                <ChatStatus story={story} session={session} size={ACTIVITY_TYPE.detail} />
              </Voltra.VStack>
              {run === undefined ? null : (
                <Clock startAt={run.startedAt} stopAt={story.staleAt} color={theme.link} />
              )}
            </Voltra.HStack>
          </Voltra.Link>
        );
      })}
    </Voltra.VStack>
  );
}

function ChatStatus({
  story,
  session,
  size,
}: {
  story: Story;
  session: SessionInfo;
  size: number;
}) {
  const status = rowStatus(session);
  const said = story.kind === "needsYou" ? statusLabels.waiting : statusLabels.working;

  if (status === said) return null;

  return (
    <Voltra.Text style={{ color: SECONDARY, fontSize: size }} numberOfLines={1}>
      {status}
    </Voltra.Text>
  );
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
      style={{
        color,
        fontSize: ACTIVITY_TYPE.detail,
        fontWeight: "600",
        fontVariant: ["tabular-nums"],
      }}
    />
  );
}

function StoryGlyph({ kind, theme }: { kind: StoryKind; theme: Theme }) {
  if (kind === "needsYou") {
    return (
      <Voltra.Symbol
        name="hand.raised.fill"
        tintColor={theme.needsYou}
        size={ACTIVITY_TYPE.glyph}
      />
    );
  }

  return <Moon size={ACTIVITY_TYPE.glyph} color={theme.link} />;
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
                backgroundColor: MOON_FILLS[spot](color),
              }}
            />
          ))}
        </Voltra.HStack>
      ))}
    </Voltra.VStack>
  );
}

const MOON_FILLS = {
  lit: (color: string) => color,
  disc: (color: string) => `${color}38`,
  none: () => "clear",
} as const;
