import { Voltra } from "@use-voltra/ios";
import type { LiveActivityEnvironment, LiveActivityVariants } from "@use-voltra/ios";
import { tellStory } from "./activity-story.ts";
import type { Story, StoryKind, StoryRow } from "./activity-story.ts";
import { readWorkProps } from "./work-props.ts";

// WARNING: the widget extension runs this alone, so it may import only `@use-voltra/ios` and plain modules.

const ACTIVITY_TYPE = {
  title: 17,
  row: 15,
  detail: 13,
  glyph: 16,
  moon: 76,
} as const;

const ACTIVITY_SPACE = { padding: 16, lines: 10, rows: 8, row: 12, glyph: 6, text: 2 } as const;

const ACCENT = "blue";

const LABEL = "primary";

const SECONDARY = "secondary";

const NOT_LIVE = "Not live";

const MOON_DISC_OPACITY = 0.22;

const MOON = [
  ["none", "disc", "lit", "lit", "none"],
  ["disc", "lit", "disc", "lit", "lit"],
  ["disc", "disc", "lit", "lit", "lit"],
  ["disc", "disc", "disc", "lit", "disc"],
  ["none", "disc", "lit", "disc", "none"],
] as const;

/**
 * The `nyte_work` Dynamic Live Activity: the Lock Screen and Dynamic Island views of the chats that
 * wait on the owner or work, from the props the app or a server push last sent, in the shape
 * `push.register` documents. Voltra bundles it for the widget extension, so its colors are system
 * ones: iOS 26 hands a Live Activity an unreliable color scheme. A stale activity, one nobody
 * updates any more, stops its clocks.
 */
// oxlint-disable-next-line import/no-default-export -- Voltra renders the entry's default export
export default function WorkActivity(
  props: unknown,
  environment: LiveActivityEnvironment,
): LiveActivityVariants {
  const work = readWorkProps(props);
  const story = work === undefined ? undefined : tellStory(work);

  if (story === undefined) return {};
  const live = !environment.isStale;

  return {
    lockScreen: (
      <Voltra.VStack
        style={{
          padding: ACTIVITY_SPACE.padding,
          gap: ACTIVITY_SPACE.lines,
          alignItems: "flex-start",
        }}
      >
        <Headline story={story} live={live} trailing />
        <ChatRows story={story} live={live} />
      </Voltra.VStack>
    ),
    island: {
      minimal: <StoryGlyph kind={story.kind} />,
      compact: {
        leading: <StoryGlyph kind={story.kind} />,
        trailing:
          story.clock === undefined || !live ? (
            <Voltra.Text style={{ color: ACCENT, fontWeight: "600" }}>{story.compact}</Voltra.Text>
          ) : (
            <Clock startAt={story.clock} />
          ),
      },
      expanded: {
        leading: <Headline story={story} live={live} />,
        trailing: <HeadlineTrailing story={story} live={live} />,
        bottom: <ChatRows story={story} live={live} />,
      },
    },
  };
}

function Headline({ story, live, trailing }: { story: Story; live: boolean; trailing?: boolean }) {
  return (
    <Voltra.Link destination={story.link}>
      <Voltra.HStack style={{ gap: ACTIVITY_SPACE.glyph, alignItems: "center" }}>
        <StoryGlyph kind={story.kind} />
        <Voltra.Text
          style={{ color: ACCENT, fontSize: ACTIVITY_TYPE.row, fontWeight: "600" }}
          numberOfLines={1}
        >
          {story.headline}
        </Voltra.Text>
        {trailing ? <Voltra.Spacer /> : null}
        {trailing ? <HeadlineTrailing story={story} live={live} /> : null}
      </Voltra.HStack>
    </Voltra.Link>
  );
}

function HeadlineTrailing({ story, live }: { story: Story; live: boolean }) {
  if (story.clock !== undefined) {
    return live ? <Clock startAt={story.clock} /> : <Detail text={NOT_LIVE} />;
  }

  return (
    <Detail text={live ? story.rest : [story.rest, NOT_LIVE].filter(Boolean).join(" \u00B7 ")} />
  );
}

function ChatRows({ story, live }: { story: Story; live: boolean }) {
  const only = story.rows.length === 1 ? story.rows[0] : undefined;

  if (only !== undefined) {
    return (
      <Voltra.Link destination={only.link}>
        <Voltra.HStack style={{ gap: ACTIVITY_SPACE.row, alignItems: "flex-end" }}>
          <Voltra.VStack style={{ gap: ACTIVITY_SPACE.text, alignItems: "flex-start", flex: 1 }}>
            <Voltra.Text
              style={{ color: LABEL, fontSize: ACTIVITY_TYPE.title, fontWeight: "600" }}
              numberOfLines={1}
            >
              {only.title}
            </Voltra.Text>
            {only.detail === undefined ? null : <Detail text={only.detail} />}
          </Voltra.VStack>
          <Moon size={ACTIVITY_TYPE.moon} />
        </Voltra.HStack>
      </Voltra.Link>
    );
  }

  return (
    <Voltra.VStack style={{ gap: ACTIVITY_SPACE.rows, alignItems: "flex-start" }}>
      {story.rows.map((row) => (
        <Voltra.Link key={row.key} destination={row.link}>
          <Voltra.HStack style={{ gap: ACTIVITY_SPACE.rows, alignItems: "flex-start" }}>
            <Voltra.VStack style={{ gap: 0, alignItems: "flex-start", flex: 1 }}>
              <Voltra.Text
                style={{ color: LABEL, fontSize: ACTIVITY_TYPE.row, fontWeight: "600" }}
                numberOfLines={1}
              >
                {row.title}
              </Voltra.Text>
              {row.detail === undefined ? null : <Detail text={row.detail} />}
            </Voltra.VStack>
            <RowClock row={row} live={live} />
          </Voltra.HStack>
        </Voltra.Link>
      ))}
    </Voltra.VStack>
  );
}

function RowClock({ row, live }: { row: StoryRow; live: boolean }) {
  if (row.since === undefined || !live) return null;

  return <Clock startAt={row.since} />;
}

function Detail({ text }: { text: string }) {
  return (
    <Voltra.Text style={{ color: SECONDARY, fontSize: ACTIVITY_TYPE.detail }} numberOfLines={1}>
      {text}
    </Voltra.Text>
  );
}

function Clock({ startAt }: { startAt: number }) {
  return (
    <Voltra.Timer
      startAtMs={startAt}
      direction="up"
      textStyle="timer"
      style={{
        color: ACCENT,
        fontSize: ACTIVITY_TYPE.detail,
        fontWeight: "600",
        fontVariant: ["tabular-nums"],
      }}
    />
  );
}

function StoryGlyph({ kind }: { kind: StoryKind }) {
  if (kind === "needsYou") {
    return <Voltra.Symbol name="hand.raised.fill" tintColor={ACCENT} size={ACTIVITY_TYPE.glyph} />;
  }

  return <Moon size={ACTIVITY_TYPE.glyph} />;
}

function Moon({ size }: { size: number }) {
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
                backgroundColor: spot === "none" ? "clear" : ACCENT,
                opacity: spot === "disc" ? MOON_DISC_OPACITY : 1,
              }}
            />
          ))}
        </Voltra.HStack>
      ))}
    </Voltra.VStack>
  );
}
