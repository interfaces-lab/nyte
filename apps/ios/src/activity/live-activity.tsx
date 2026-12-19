import { Voltra } from "@use-voltra/ios";
import type { LiveActivityEnvironment, LiveActivityVariants } from "@use-voltra/ios";
import { tellStory } from "./activity-story.ts";
import type { Story, StoryKind } from "./activity-story.ts";
import type { WorkProps } from "./work-props.ts";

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
 * wait on the owner or work, from the props the app last sent. It draws nothing until every field
 * of {@link WorkProps} is present.
 *
 * Voltra bundles it for the widget extension. It uses system colours because iOS 26 hands a Live
 * Activity an unreliable colour scheme. A stale activity, one nobody updates any more, stops its
 * clocks.
 */
// oxlint-disable-next-line import/no-default-export -- Voltra renders the entry's default export
export default function WorkActivity(
  props: Partial<WorkProps>,
  environment: LiveActivityEnvironment,
): LiveActivityVariants {
  const { server, waiting, working, waitingCount, workingCount } = props;

  if (
    server === undefined ||
    waiting === undefined ||
    working === undefined ||
    waitingCount === undefined ||
    workingCount === undefined
  ) {
    return {};
  }
  const story = tellStory({ server, waiting, working, waitingCount, workingCount });

  if (story === undefined) return {};
  const live = !environment.isStale;

  return {
    lockScreen: (
      <Voltra.VStack
        alignment="leading"
        spacing={ACTIVITY_SPACE.lines}
        style={{
          padding: ACTIVITY_SPACE.padding,
          width: "100%",
        }}
      >
        <Headline story={story} live={live} trailing />
        <ChatRows story={story} live={live} showMoon />
      </Voltra.VStack>
    ),
    island: {
      minimal: <StoryGlyph kind={story.kind} />,
      compact: {
        leading: <StoryGlyph kind={story.kind} />,
        trailing:
          story.clock === undefined || !live ? (
            <Voltra.Text
              style={{
                color: ACCENT,
                fontSize: ACTIVITY_TYPE.detail,
                fontWeight: "600",
                fontVariant: ["tabular-nums"],
              }}
            >
              {story.compact}
            </Voltra.Text>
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
      <Voltra.HStack alignment="center" spacing={ACTIVITY_SPACE.glyph}>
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

  const text = live ? story.rest : [story.rest, NOT_LIVE].filter(Boolean).join(" \u00B7 ");

  return text === "" ? null : <Detail text={text} />;
}

function ChatRows({
  story,
  live,
  showMoon = false,
}: {
  story: Story;
  live: boolean;
  showMoon?: boolean;
}) {
  const only = story.rows.length === 1 ? story.rows[0] : undefined;

  if (only !== undefined) {
    return (
      <Voltra.Link destination={only.link}>
        <Voltra.HStack
          alignment={showMoon ? "bottom" : "center"}
          spacing={ACTIVITY_SPACE.row}
          style={{ width: "100%" }}
        >
          <Voltra.VStack
            alignment="leading"
            spacing={ACTIVITY_SPACE.text}
            style={{ width: "100%" }}
          >
            <Voltra.Text
              style={{ color: LABEL, fontSize: ACTIVITY_TYPE.title, fontWeight: "600" }}
              numberOfLines={1}
            >
              {only.title}
            </Voltra.Text>
            {only.detail === undefined ? null : <Detail text={only.detail} />}
          </Voltra.VStack>
          {showMoon ? <Moon size={ACTIVITY_TYPE.moon} /> : null}
        </Voltra.HStack>
      </Voltra.Link>
    );
  }

  return (
    <Voltra.VStack alignment="leading" spacing={ACTIVITY_SPACE.rows} style={{ width: "100%" }}>
      {story.rows.map((row) => (
        <Voltra.Link key={row.key} destination={row.link}>
          <Voltra.HStack
            alignment={row.detail === undefined ? "center" : "top"}
            spacing={ACTIVITY_SPACE.rows}
            style={{ width: "100%" }}
          >
            <Voltra.VStack alignment="leading" spacing={0} style={{ width: "100%" }}>
              <Voltra.Text
                style={{ color: LABEL, fontSize: ACTIVITY_TYPE.row, fontWeight: "600" }}
                numberOfLines={1}
              >
                {row.title}
              </Voltra.Text>
              {row.detail === undefined ? null : <Detail text={row.detail} />}
            </Voltra.VStack>
            {row.since === undefined || !live ? null : <Clock startAt={row.since} />}
          </Voltra.HStack>
        </Voltra.Link>
      ))}
    </Voltra.VStack>
  );
}

function Detail({ text }: { text: string }) {
  return (
    <Voltra.Text style={{ color: SECONDARY, fontSize: ACTIVITY_TYPE.detail }} numberOfLines={1}>
      {text}
    </Voltra.Text>
  );
}

// WARNING: SwiftUI Text(timerInterval:) expands to fill proposed width unless bounded.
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
        textAlign: "right",
        width: 42,
        maxHeight: 18,
      }}
      modifiers={[Voltra.modifiers.minimumScaleFactor(0.75), Voltra.modifiers.layoutPriority(1)]}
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
    <Voltra.VStack
      spacing={gap}
      style={{ width: size, height: size, minWidth: size, minHeight: size }}
    >
      {MOON.map((row, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- the mark's rows are a fixed grid, known by their place
        <Voltra.HStack key={index} spacing={gap}>
          {row.map((spot, column) => (
            <Voltra.View
              // oxlint-disable-next-line react/no-array-index-key -- the mark's spots are a fixed grid, known by their place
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
