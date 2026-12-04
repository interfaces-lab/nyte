import { ActionSheetIOS, Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { FileStatus } from "@nyte-ai/sdk";
import { DiffStat } from "./diff-stat.tsx";
import { Glyph } from "../ui/glyph.tsx";
import type { Tone } from "../ui/theme.ts";
import { haptic } from "../ui/haptics.ts";
import { Loader } from "../ui/loader.tsx";
import { Disclosure, Row } from "../ui/row.tsx";
import type { RowTarget } from "../ui/row.tsx";
import { tokens, useTheme, iconSizes, textStyles, textTones } from "../ui/theme.ts";

/** Something a person can do with a changed file from its row's menu, such as Quick Look. */
export interface FileChoice {
  readonly label: string;
  readonly run: () => void;
}

const statuses: Record<
  FileStatus,
  { word: string | undefined; tone: Tone | undefined; glyph: Tone }
> = {
  added: { word: "New", tone: "successInk", glyph: "successInk" },
  untracked: { word: "New", tone: "successInk", glyph: "successInk" },
  modified: { word: undefined, tone: undefined, glyph: "secondaryLabel" },
  conflicted: { word: "Conflicted", tone: "errorInk", glyph: "errorInk" },
  deleted: { word: "Deleted", tone: "errorInk", glyph: "errorInk" },
  renamed: { word: "Renamed", tone: undefined, glyph: "secondaryLabel" },
};

export function FileRow({
  path,
  status,
  added,
  removed,
  detail,
  expanded,
  last,
  choices = [],
  busy = false,
  ...action
}: {
  path: string;
  status: FileStatus;
  added: number;
  removed: number;
  detail?: string;
  expanded?: boolean;
  last?: boolean;
  /** The row's menu. A long press opens it, and a tap does too on a row with nothing else to do. */
  choices?: readonly FileChoice[];
  busy?: boolean;
} & RowTarget) {
  const theme = useTheme();
  const slash = path.lastIndexOf("/");
  const name = slash < 0 ? path : path.slice(slash + 1);
  const folder = slash <= 0 ? "" : path.slice(0, slash);
  const { word, tone, glyph } = statuses[status];
  const context = [folder, detail ?? ""].filter((part) => part !== "").join(" · ");
  const actionable = action.href !== undefined || action.onPress !== undefined;
  const menu = choices.length > 0 && action.href === undefined;
  const label = [name, context, word ?? "", `${String(added)} added, ${String(removed)} removed`]
    .filter((part) => part !== "")
    .join(", ");

  const row = (
    <Row
      {...(menu ? {} : action)}
      height="double"
      separator={last !== true}
      expanded={expanded}
      accessibilityLabel={label}
      leading={<Glyph name="doc.fill" tone={glyph} />}
      title={
        <html.span
          style={[
            textStyles.rowLabel,
            styles.clamp,
            status === "deleted" && textTones.secondaryLabel,
            status === "deleted" && styles.struck,
          ]}
        >
          {name}
        </html.span>
      }
      subtitle={
        context === "" && word === undefined ? undefined : (
          <html.span style={[textStyles.meta, styles.clamp]}>
            {context}
            {context !== "" && word !== undefined ? " · " : null}
            {word === undefined ? null : (
              <html.span style={tone === undefined ? null : textTones[tone]}>{word}</html.span>
            )}
          </html.span>
        )
      }
      meta={added === 0 && removed === 0 ? undefined : <DiffStat added={added} removed={removed} />}
      trailing={
        busy ? (
          <Loader size={iconSizes.status} color={theme.secondaryLabel} />
        ) : expanded === true ? (
          <OpenAccessory />
        ) : actionable ? (
          <Disclosure />
        ) : undefined
      }
    />
  );

  if (!menu) return row;

  const showChoices = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: name,
        options: ["Cancel", ...choices.map((choice) => choice.label)],
        cancelButtonIndex: 0,
      },
      (index) => choices[index - 1]?.run(),
    );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, expanded }}
      accessibilityActions={choices.map((choice) => ({ name: choice.label, label: choice.label }))}
      onAccessibilityAction={(event) =>
        choices.find((choice) => choice.label === event.nativeEvent.actionName)?.run()
      }
      onPress={action.onPress ?? (busy ? undefined : showChoices)}
      onLongPress={
        busy
          ? undefined
          : () => {
              haptic("light");
              showChoices();
            }
      }
    >
      {({ pressed }) => <html.div style={pressed && styles.pressed}>{row}</html.div>}
    </Pressable>
  );
}

function OpenAccessory() {
  const theme = useTheme();

  return (
    <html.div style={styles.accessory} aria-hidden>
      <SymbolView
        name="chevron.down"
        size={iconSizes.chevron}
        weight="semibold"
        tintColor={theme.tertiaryLabel}
      />
    </html.div>
  );
}

const styles = css.create({
  clamp: { lineClamp: 1, textAlign: "start" },
  struck: { textDecorationLine: "line-through" },
  accessory: { display: "flex", alignItems: "center", flexShrink: 0 },
  pressed: { backgroundColor: tokens.translucentCard },
});
