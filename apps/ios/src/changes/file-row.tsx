import type { ReactElement } from "react";
import { View } from "react-native";
import type { AccessibilityActionEvent } from "react-native";
import { css, html } from "react-strict-dom";
import { Host } from "@expo/ui";
import { Button, ContextMenu, RNHostView, Section } from "@expo/ui/swift-ui";
import { disabled } from "@expo/ui/swift-ui/modifiers";
import { pathLeaf } from "@nyte-ai/sdk/view";
import type { FileStatus } from "@nyte-ai/sdk/view";
import { Glyph } from "../ui/glyph.tsx";
import { Loader } from "../ui/loader.tsx";
import { Row } from "../ui/row.tsx";
import { iconSizes, textStyles, textTones, tokens, useTheme } from "../ui/theme.ts";
import type { Tone } from "../ui/theme.ts";
import type { FileChange } from "./diff-lines.ts";
import { useFileActionsContext } from "./file-actions.ts";
import type { FileMenu } from "./file-actions.ts";
import { DiffStat } from "./diff-stat.tsx";
import { Text } from "@nyte-ai/ui/text";

const STATUSES: Record<FileStatus, { word: string | undefined; tone: Tone }> = {
  added: { word: "New", tone: "successInk" },
  untracked: { word: "New", tone: "successInk" },
  modified: { word: undefined, tone: "secondaryLabel" },
  conflicted: { word: "Conflicted", tone: "errorInk" },
  deleted: { word: "Deleted", tone: "errorInk" },
  renamed: { word: "Renamed", tone: "secondaryLabel" },
};

const ACTIVATE = "activate";

/**
 * A changed file: name, folder and status, and its diff stat. A file with a diff expands and
 * collapses on tap; a long press opens Quick Look, Copy Path and, for a working-tree change, Discard.
 */
export function FileRow({
  file,
  expanded,
  separator,
  onToggle,
}: {
  file: FileChange;
  /** Whether the diff shows, or undefined for a file without one. */
  expanded: boolean | undefined;
  separator: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  const actions = useFileActionsContext();
  const menu = actions.menu(file);
  const busy = actions.previewing === file.path;
  const slash = file.path.lastIndexOf("/");
  const folder = slash <= 0 ? "" : file.path.slice(0, slash);
  const status = STATUSES[file.status];
  const context = [folder, file.detail ?? ""].filter((part) => part !== "").join(" \u00B7 ");
  const deleted = file.status === "deleted";

  const label = [
    pathLeaf(file.path),
    context,
    status.word ?? "",
    `${String(file.added)} added, ${String(file.removed)} removed`,
  ]
    .filter((part) => part !== "")
    .join(", ");

  const row = (
    <Row
      onClick={expanded === undefined ? undefined : onToggle}
      size="double"
      separator={separator}
      expanded={expanded}
      busy={busy}
      accessibilityLabel={label}
      leading={<Glyph name="doc.fill" tone={status.tone} />}
      label={
        <html.span style={[textStyles.rowLabel, styles.clamp, deleted && styles.deleted]}>
          {pathLeaf(file.path)}
        </html.span>
      }
      description={<FileSubtitle context={context} word={status.word} tone={status.tone} />}
      meta={
        file.added === 0 && file.removed === 0 ? undefined : (
          <DiffStat added={file.added} removed={file.removed} />
        )
      }
      trailing={
        busy ? (
          <Loader size={iconSizes.status} color={theme.secondaryLabel} />
        ) : (
          <ExpandChevron expanded={expanded} />
        )
      }
    />
  );

  if (menu.actions.length === 0) return row;

  return (
    <FileContextMenu menu={menu} label={label} expanded={expanded} busy={busy} onToggle={onToggle}>
      {row}
    </FileContextMenu>
  );
}

function FileSubtitle({
  context,
  word,
  tone,
}: {
  context: string;
  word: string | undefined;
  tone: Tone;
}) {
  if (context === "" && word === undefined) return null;

  return (
    <Text size="base" tone="secondary" tabular style={styles.clamp}>
      {context}
      {context !== "" && word !== undefined ? " \u00B7 " : null}
      {word === undefined ? null : <html.span style={textTones[tone]}>{word}</html.span>}
    </Text>
  );
}

function ExpandChevron({ expanded }: { expanded: boolean | undefined }) {
  if (expanded === undefined) return null;

  return (
    <html.div style={[styles.chevron, expanded && styles.open]} aria-hidden>
      <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
    </html.div>
  );
}

function FileContextMenu({
  menu,
  label,
  expanded,
  busy,
  onToggle,
  children,
}: {
  menu: FileMenu;
  label: string;
  expanded: boolean | undefined;
  busy: boolean;
  onToggle: () => void;
  children: ReactElement;
}) {
  const refused = menu.refusal !== undefined;
  const offered = menu.actions.filter((action) => !(refused && action.needsHost));

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const name = event.nativeEvent.actionName;

    if (name === ACTIVATE) {
      if (expanded !== undefined) onToggle();

      return;
    }

    offered.find((action) => action.title === name)?.run();
  };

  return (
    <Host style={MENU_HOST} ignoreSafeArea="all">
      <ContextMenu>
        <ContextMenu.Trigger>
          <RNHostView matchContents boundedByHost>
            <View
              accessible
              accessibilityRole={expanded === undefined ? undefined : "button"}
              accessibilityLabel={label}
              accessibilityState={{ expanded, busy }}
              accessibilityActions={[
                ...(expanded === undefined ? [] : [{ name: ACTIVATE }]),
                ...offered.map((action) => ({ name: action.title, label: action.title })),
              ]}
              onAccessibilityAction={onAccessibilityAction}
            >
              {children}
            </View>
          </RNHostView>
        </ContextMenu.Trigger>
        <ContextMenu.Items>
          <Section title={menu.refusal}>
            {menu.actions.map((action) => (
              <Button
                key={action.title}
                label={action.title}
                systemImage={action.systemImage}
                role={action.destructive ? "destructive" : undefined}
                onPress={action.run}
                modifiers={refused && action.needsHost ? [disabled()] : undefined}
              />
            ))}
          </Section>
        </ContextMenu.Items>
      </ContextMenu>
    </Host>
  );
}

const MENU_HOST = { alignSelf: "stretch" } as const;

const styles = css.create({
  clamp: { lineClamp: 1, textAlign: "start" },
  deleted: { color: tokens.secondaryLabel, textDecorationLine: "line-through" },
  chevron: { display: "flex", alignItems: "center", flexShrink: 0 },
  open: { transform: "rotate(90deg)" },
});
