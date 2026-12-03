import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { FileStatus } from "@nyte-ai/sdk";
import { DiffStat } from "../ui/badge.tsx";
import { Glyph } from "../ui/glyph.tsx";
import type { GlyphTone } from "../ui/glyph.tsx";
import { Accessory, Row } from "../ui/row.tsx";
import type { RowAction } from "../ui/row.tsx";
import { glyphs, textStyles, textTones, useTheme } from "../ui/theme.ts";

const statuses: Record<
  FileStatus,
  { word: string | undefined; tone: "added" | "removed" | "error" | undefined; glyph: GlyphTone }
> = {
  added: { word: "New", tone: "added", glyph: "successInk" },
  untracked: { word: "New", tone: "added", glyph: "successInk" },
  modified: { word: undefined, tone: undefined, glyph: "secondaryLabel" },
  conflicted: { word: "Conflicted", tone: "error", glyph: "errorInk" },
  deleted: { word: "Deleted", tone: "removed", glyph: "errorInk" },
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
  ...action
}: {
  path: string;
  status: FileStatus;
  added: number;
  removed: number;
  detail?: string;
  expanded?: boolean;
  last?: boolean;
} & RowAction) {
  const slash = path.lastIndexOf("/");
  const name = slash < 0 ? path : path.slice(slash + 1);
  const folder = slash <= 0 ? "" : path.slice(0, slash);
  const { word, tone, glyph } = statuses[status];
  const context = [folder, detail ?? ""].filter((part) => part !== "").join(" · ");
  const actionable = action.href !== undefined || action.onPress !== undefined;

  return (
    <Row
      {...action}
      height="double"
      last={last}
      expanded={expanded}
      label={[name, context, word ?? "", `${String(added)} added, ${String(removed)} removed`]
        .filter((part) => part !== "")
        .join(", ")}
      leading={<Glyph name="doc.fill" tone={glyph} />}
      title={
        <html.span
          style={[
            textStyles.rowLabel,
            styles.clamp,
            status === "deleted" && textTones.secondary,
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
      accessory={
        expanded === true ? <OpenAccessory /> : actionable ? <Accessory kind="push" /> : undefined
      }
    />
  );
}

function OpenAccessory() {
  const theme = useTheme();

  return (
    <html.div style={styles.accessory} aria-hidden>
      <SymbolView
        name="chevron.down"
        size={glyphs.chevron}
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
});
