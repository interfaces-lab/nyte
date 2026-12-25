import { Host } from "@expo/ui";
import { Picker, Text } from "@expo/ui/swift-ui";
import { accessibilityLabel, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { Pressable, StyleSheet, View } from "react-native";
import { css, html } from "react-strict-dom";
import { Card } from "../ui/card.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { sizes, space, textStyles, textTones, tokens, useIconTint, useTheme } from "../ui/theme.ts";
import { usageLabel, usageValue } from "./usage.ts";
import type { Measure, usageReport } from "./usage.ts";
import { Text as NdsText } from "@nyte-ai/ui/text";

type Report = ReturnType<typeof usageReport>;

const LEGEND_ROW = 40;

export function UsageHeader({
  range,
  onRangeChange,
  days,
  report,
  measure,
  onMeasureToggle,
  selected,
  onSelect,
  split,
  onSplitChange,
  notice,
  onRetry,
}: {
  range: number;
  onRangeChange: (days: number) => void;
  days: readonly string[];
  report: Report | undefined;
  measure: Measure;
  onMeasureToggle: () => void;
  selected: string | undefined;
  onSelect: (day: string | undefined) => void;
  split: string;
  onSplitChange: (split: string) => void;
  notice: string | undefined;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const colors = [
    theme.link,
    useIconTint("purple").ink,
    useIconTint("teal").ink,
    theme.secondaryLabel,
  ];
  const total = report?.[measure] ?? 0;
  const other = measure === "cost" ? "tokens" : "cost";
  const end = days[range - 1];
  const period =
    report?.bars.find((b) => b.day === selected)?.label ??
    `${usageLabel(days[0])} – ${usageLabel(end)}`;
  const suffix = measure === "tokens" ? " tokens" : "";
  const peak = Math.max(0, ...(report?.bars.map((b) => b.total) ?? []));
  const costLabel = report?.missingCost ? "Reported cost" : "Estimated cost";
  return (
    <Inset>
      <html.div style={styles.header}>
        <Host matchContents={{ vertical: true }}>
          <Picker
            selection={range}
            onSelectionChange={onRangeChange}
            modifiers={[pickerStyle("segmented"), accessibilityLabel("Spending period")]}
          >
            {[7, 30, 90].map((n) => (
              <Text key={n} modifiers={[tag(n)]}>
                {`${String(n)} days`}
              </Text>
            ))}
          </Picker>
        </Host>
        {notice === undefined ? null : (
          <html.button onClick={onRetry} style={styles.notice}>
            <NdsText size="base" tone="secondary" tabular style={styles.grow}>
              {notice}
            </NdsText>
            <html.span style={[textStyles.content, textTones.link]}>Retry</html.span>
          </html.button>
        )}
        {report === undefined ? (
          notice === undefined ? (
            <NdsText size="base" tone="secondary" tabular role="status" style={styles.note}>
              Loading usage…
            </NdsText>
          ) : null
        ) : report.legend.length === 0 ? (
          <NdsText size="base" tone="secondary" tabular style={styles.note}>
            No usage recorded for this period.
          </NdsText>
        ) : (
          <>
            <Card inset="none">
              <html.div style={styles.totals}>
                <html.div style={styles.measure}>
                  <html.button
                    style={styles.metric}
                    onClick={onMeasureToggle}
                    aria-label={`${usageValue(total, measure) + suffix}. Show ${other}`}
                  >
                    <html.span style={[textStyles.effortValue, styles.amount]}>
                      {usageValue(total, measure) + suffix}
                    </html.span>
                    <Glyph name="arrow.up.arrow.down" size="chip" />
                  </html.button>
                  <NdsText size="base" tone="secondary" tabular>
                    {`${
                      usageValue(report[other], other) +
                      (other === "tokens" ? " tokens" : ` ${costLabel.toLowerCase()}`)
                    } · ${period}`}
                  </NdsText>
                  {report.missingCost ? (
                    <NdsText size="base" tone="secondary" tabular>
                      Some runs have no reported cost.
                    </NdsText>
                  ) : null}
                </html.div>
                <View style={frame.chart}>
                  {report.bars.map((bar, i) => (
                    <Pressable
                      key={bar.day}
                      accessibilityRole="button"
                      accessibilityState={{ selected: bar.day === selected }}
                      accessibilityLabel={`${bar.label}, ${usageValue(
                        bar.total,
                        measure,
                      )}${measure === "tokens" ? " tokens" : ""}`}
                      onPress={() => onSelect(selected === bar.day ? undefined : bar.day)}
                      style={[
                        frame.column,
                        selected !== undefined && bar.day !== selected && frame.dim,
                      ]}
                    >
                      <View style={frame.slot}>
                        <View
                          style={[
                            frame.stack,
                            {
                              height: peak === 0 ? 0 : `${(bar.total / peak) * 100}%`,
                            },
                          ]}
                        >
                          {bar.parts.map((value, j) =>
                            value === 0 ? null : (
                              <View
                                key={colors[j]}
                                style={{ backgroundColor: colors[j], flex: value / bar.total }}
                              />
                            ),
                          )}
                        </View>
                      </View>
                      {range === 7 ? (
                        <NdsText size="base" tone="secondary" tabular>
                          {i === 6 ? "Today" : usageLabel(bar.day, true)}
                        </NdsText>
                      ) : null}
                    </Pressable>
                  ))}
                </View>
                {range === 7 ? null : (
                  <html.div style={styles.line}>
                    {[days[0], days[Math.floor(days.length / 2)], end].map((day) => (
                      <NdsText size="base" tone="secondary" tabular key={day}>
                        {usageLabel(day)}
                      </NdsText>
                    ))}
                  </html.div>
                )}
              </html.div>
            </Card>
            <html.div style={styles.section}>
              <html.div style={styles.sectionTitle}>
                <html.h2 style={[textStyles.content, textTones.secondaryLabel, styles.title]}>
                  Models
                </html.h2>
                <NdsText size="base" tone="secondary" tabular>
                  {measure === "tokens" ? "Tokens" : costLabel}
                </NdsText>
              </html.div>
              <Card inset="none">
                {report.legend.map(({ name, value }, i) => (
                  <html.div key={colors[i]} style={styles.legend}>
                    <View style={[frame.dot, { backgroundColor: colors[i] }]} />
                    <html.div
                      style={[styles.legendBody, i < report.legend.length - 1 && styles.hairline]}
                    >
                      <html.span style={[textStyles.body, styles.grow]}>{name}</html.span>
                      {total === 0 ? null : (
                        <NdsText size="base" tone="secondary" tabular>
                          {`${String(Math.round((value / total) * 100))}%`}
                        </NdsText>
                      )}
                      <html.span style={[textStyles.body, styles.number]}>
                        {usageValue(value, measure)}
                      </html.span>
                    </html.div>
                  </html.div>
                ))}
              </Card>
            </html.div>
          </>
        )}
        <Host matchContents={{ vertical: true }}>
          <Picker
            selection={split}
            onSelectionChange={onSplitChange}
            modifiers={[pickerStyle("segmented"), accessibilityLabel("Break down usage by")]}
          >
            {["Folders", "Chats"].map((name) => (
              <Text key={name} modifiers={[tag(name)]}>
                {name}
              </Text>
            ))}
          </Picker>
        </Host>
      </html.div>
    </Inset>
  );
}

const frame = StyleSheet.create({
  chart: { height: sizes.target * 3, flexDirection: "row", gap: space.tight / 2 },
  column: { flex: 1, alignItems: "center", gap: space.tight },
  slot: { flex: 1, justifyContent: "flex-end", width: "100%", alignItems: "center" },
  stack: {
    width: "100%",
    maxWidth: sizes.glyphSlot,
    overflow: "hidden",
    borderTopLeftRadius: space.tight,
    borderTopRightRadius: space.tight,
    flexDirection: "column-reverse",
  },
  dot: { height: space.control, width: space.control, borderRadius: space.tight },
  dim: { opacity: 0.35 },
});

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "column",
    gap: space.gutter,
    paddingTop: space.slot,
    paddingBottom: space.gutter,
  },
  totals: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    padding: space.gutter,
  },
  measure: { display: "flex", flexDirection: "column", gap: space.tight / 2 },
  amount: { fontWeight: 600, fontVariant: "tabular-nums", flexShrink: 1 },
  section: { display: "flex", flexDirection: "column" },
  sectionTitle: {
    display: "flex",
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: space.control,
    paddingInline: space.gutter,
    paddingBottom: space.glyphLabel,
  },
  title: { margin: 0, textAlign: "start" },
  note: { paddingInline: space.gutter, textAlign: "start" },
  number: { fontVariant: "tabular-nums", flexShrink: 0 },
  metric: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: space.control,
    minHeight: sizes.target,
    borderWidth: 0,
    padding: 0,
    backgroundColor: "transparent",
  },
  line: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.control,
  },
  legend: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    paddingInlineStart: space.gutter,
  },
  legendBody: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: space.slot,
    minHeight: LEGEND_ROW,
    paddingBlock: space.tight,
    paddingInlineEnd: space.gutter,
  },
  hairline: {
    borderBottomWidth: sizes.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.divider,
  },
  grow: { flexGrow: 1, flexShrink: 1, minWidth: 0, textAlign: "start" },
  notice: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.control,
    minHeight: sizes.target,
    borderWidth: 0,
    paddingBlock: 0,
    paddingInline: space.gutter,
    backgroundColor: "transparent",
  },
});
