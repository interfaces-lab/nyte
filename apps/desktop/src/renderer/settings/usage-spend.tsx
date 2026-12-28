import { Card } from "@nyte-ai/ui/card";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { formatTokens } from "@nyte-ai/sdk/view";
import { formatPercent, formatUsd, formatUsdPrecise, groupDigits } from "../lib/usage-format.ts";
import { ModelColumns } from "./usage-models.tsx";
import { Bone } from "./usage-parts.tsx";
import { promptTokens } from "./usage-view.ts";
import type { UsageDerived } from "./usage-view.ts";

const figure = { fontVariantNumeric: "tabular-nums" } as const;

const styles = create({
  lead: { display: "flex", flexDirection: "column", gap: space.s1 },
  label: { color: role.contentSecondary },
  amount: {
    ...figure,
    margin: 0,
    color: role.contentPrimary,
    fontSize: type.font2xl,
    fontWeight: type.weightSemibold,
    lineHeight: type.leading2xl,
    letterSpacing: "-0.01em",
  },
  meta: { ...figure, margin: 0, color: role.contentTertiary },
  changeArrow: { color: role.contentAccent },
  stats: {
    display: "grid",
    gridTemplateColumns: {
      default: "repeat(4, minmax(0, 1fr))",
      "@container usage (max-width: 560px)": "repeat(2, minmax(0, 1fr))",
    },
    gap: space.s3,
    margin: 0,
    paddingBlockStart: space.s4,
    borderBlockStartWidth: 1,
    borderBlockStartStyle: "solid",
    borderBlockStartColor: role.strokeQuaternary,
  },
  stat: { display: "flex", flexDirection: "column", gap: space.s0_5, minWidth: 0 },
  statLabel: { color: role.contentTertiary },
  statValue: { ...figure, margin: 0, color: role.contentPrimary, fontWeight: type.weightMedium },
  statMeta: { ...figure, margin: 0, color: role.contentTertiary },
});

/** What the range cost or used, beside the prior period, per day by model, and the figures behind it. */
export function SpendCard({
  usage,
  rangeLabel,
  priorLabel,
}: {
  readonly usage: UsageDerived;
  readonly rangeLabel: string;
  readonly priorLabel: string;
}): ReactElement {
  const cost = usage.measure === "cost";

  return (
    <Card variant="filled" gap={4} aria-label="Spend">
      <div {...props(styles.lead)}>
        <span {...props(text.sm, styles.label)}>
          {cost ? "Spent" : "Used"}, {rangeLabel}
        </span>
        <p {...props(styles.amount)}>
          {cost ? formatUsd(usage.amount) : `${formatTokens(usage.amount)} tokens`}
        </p>
        {usage.change !== undefined && (
          <p {...props(text.sm, styles.meta)}>
            <span
              {...props(usage.change > 0 ? intent.warning : intent.success, styles.changeArrow)}
            >
              {usage.change > 0 ? "↑" : "↓"} {formatPercent(Math.abs(usage.change))}
            </span>{" "}
            vs {priorLabel}
          </p>
        )}
      </div>
      <ModelColumns usage={usage} />
      <UsageFigures usage={usage} />
    </Card>
  );
}

/** The Spend card's shape while the first report is read. */
export function SpendBone(): ReactElement {
  return (
    <Card variant="filled" gap={4} aria-hidden="true">
      <Bone width={96} height={12} />
      <Bone width={128} height={24} />
      <Bone width="100%" height={128} />
    </Card>
  );
}

function UsageFigures({ usage }: { readonly usage: UsageDerived }): ReactElement {
  const prompt = promptTokens(usage.totals);

  const items: readonly (readonly [string, string, string])[] = [
    [
      "Chats",
      groupDigits(String(usage.chats)),
      usage.priced && usage.chats > 0
        ? `${formatUsdPrecise(usage.totals.cost / usage.chats)} each`
        : "",
    ],
    ["Tokens", formatTokens(usage.totals.tokens), `${formatTokens(usage.totals.output)} output`],
    [
      "Cache hit",
      prompt === 0 ? "—" : formatPercent(usage.totals.cacheRead / prompt),
      `${formatTokens(usage.totals.cacheRead)} read`,
    ],
    usage.priced
      ? ["Saved by cache", formatUsd(usage.totals.cacheSavings), "vs list input price"]
      : ["Models", String(usage.models.length), "used in range"],
  ];

  return (
    <dl {...props(styles.stats)}>
      {items.map(([label, value, meta]) => (
        <div key={label} {...props(styles.stat)}>
          <dt {...props(text.sm, styles.statLabel)}>{label}</dt>
          <dd {...props(text.lg, styles.statValue)}>{value}</dd>
          {meta !== "" && <dd {...props(text.xs, styles.statMeta)}>{meta}</dd>}
        </div>
      ))}
    </dl>
  );
}
