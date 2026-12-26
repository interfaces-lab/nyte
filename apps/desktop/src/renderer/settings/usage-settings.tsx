import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { create, props } from "@stylexjs/stylex";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
// oxlint-disable-next-line no-restricted-imports -- the compiler widens deriveUsage to every later call that reads it, so a hover or tab switch would re-derive the report
import { useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { persisted, usePersisted } from "../lib/persisted.ts";
import { settings } from "../theme/schema.stylex.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { LimitCards } from "./limits.tsx";
import { listPrices, toSnapshot, useUsageReport } from "./usage-data.ts";
import { ModelColumns, TopModels } from "./usage-models.tsx";
import { Empty, Notice, PinnedModel, SectionHead, UsageFocusContext } from "./usage-parts.tsx";
import type { UsageFocus } from "./usage-parts.tsx";
import { usageStyles as styles } from "./usage-settings.stylex.ts";
import { SpendBone, SpendCard, UsageFigures } from "./usage-spend.tsx";
import { MODEL_DETAILS, ModelTable, ShareRows } from "./usage-tables.tsx";
import type { ModelDetail } from "./usage-tables.tsx";
import {
  defaultGrain,
  deriveUsage,
  describeEmptyRange,
  priorLabel,
  timeLabel,
  usageWindow,
  USAGE_RANGE_LABELS,
  USAGE_RANGES,
  windowLabel,
} from "./usage-view.ts";
import type { UsageGrain, UsageMeasure, UsageRange } from "./usage-view.ts";

const RANGE_OPTIONS = ["30d", "7d", "90d", "all"] as const satisfies readonly UsageRange[];

const SPLITS = [
  { value: "folders", label: "Folders", noun: "folder" },
  { value: "chats", label: "Chats", noun: "chat" },
] as const;

const SPLIT_VALUES = ["folders", "chats"] as const;

const GRAINS = [
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
] as const satisfies readonly { readonly value: UsageGrain; readonly label: string }[];

const MEASURES = [
  { value: "cost", label: "Cost" },
  { value: "tokens", label: "Tokens" },
] as const satisfies readonly { readonly value: UsageMeasure; readonly label: string }[];

const layout = create({
  overview: { display: "flex", flexWrap: "wrap", gap: settings.cardGap },
  slot: { display: "flex", flexDirection: "column", flex: "1 1 12rem", minWidth: 0 },
  wide: { flex: "1 1 100%" },
});

const usageRange = persisted(
  "nyte:usage-range:v1",
  Type.Enum(["30d", "7d", "90d", "all"]),
  RANGE_OPTIONS[0],
);

const usageSplit = persisted(
  "nyte:usage-split:v1",
  Type.Enum(["folders", "chats"]),
  SPLIT_VALUES[0],
);

function useUsageRange() {
  return [usePersisted(usageRange), usageRange.set] as const;
}

function useUsageSplit() {
  return [usePersisted(usageSplit), usageSplit.set] as const;
}

export function UsageRangePicker(): ReactElement {
  const [range, setRange] = useUsageRange();

  return (
    <Segmented
      label="Usage range"
      value={range}
      options={USAGE_RANGES.map((option) => ({ value: option, label: USAGE_RANGE_LABELS[option] }))}
      onChange={setRange}
    />
  );
}

export function UsageSettings({
  connection,
  modelsView,
  workspaces,
  away,
}: {
  readonly connection: Connection;
  readonly modelsView: ModelsView | undefined;
  readonly workspaces: readonly WorkspacesWorkspace[];
  /** Stands in for figures that can't be read while the server is away. */
  readonly away?: ReactNode;
}): ReactNode {
  const [openedAt] = useState(() => Date.now());
  const [range, setRange] = useUsageRange();
  const [split, setSplit] = useUsageSplit();
  const [grainChoice, setGrain] = useState<UsageGrain | undefined>(undefined);
  const [measure, setMeasure] = useState<UsageMeasure>("cost");
  const [detail, setDetail] = useState<ModelDetail>("chat");
  const [hovered, setHovered] = useState<string | undefined>(undefined);
  const [pinned, setPinned] = useState<string | undefined>(undefined);
  const requested = usageWindow(range, openedAt);

  const { read, superseded, error, isFetching, refresh } = useUsageReport(connection, requested);

  const prices = useMemo(() => listPrices(modelsView), [modelsView]);

  const report = useMemo(
    () => (read === undefined ? undefined : toSnapshot(read, workspaces, prices)),
    [read, workspaces, prices],
  );

  const shown = read?.window ?? requested;
  const grain = grainChoice ?? defaultGrain(shown, report?.earliestDay);

  const usage = useMemo(
    () =>
      read === undefined || report === undefined
        ? undefined
        : deriveUsage({
            report,
            window: read.window,
            grain,
            measure,
            prices,
          }),
    [read, report, grain, measure, prices],
  );

  const focus: UsageFocus = {
    active: hovered ?? pinned,
    pinned,
    names: new Map(usage?.models.map((model) => [model.key, model.model]) ?? []),
    hover: setHovered,
    toggle: (key) => setPinned((current) => (current === key ? undefined : key)),
  };

  const refreshButton = (
    <Button variant="outline" loading={isFetching} onClick={refresh}>
      Refresh Usage
    </Button>
  );

  const empty =
    report === undefined || usage === undefined || report.entries.length > 0
      ? undefined
      : describeEmptyRange(report, shown);

  const showDetail = MODEL_DETAILS.find((option) => option.value === detail) ?? MODEL_DETAILS[0];
  const splitOption = SPLITS.find((option) => option.value === split) ?? SPLITS[0];

  if (read === undefined && away !== undefined) return away;
  const freshness = superseded ? styles.superseded : styles.fresh;

  return (
    <UsageFocusContext value={focus}>
      <div {...props(styles.page)}>
        {(report === undefined || superseded) && (
          <span role="status" {...props(srOnly)}>
            Reading local history…
          </span>
        )}

        <div aria-busy={report === undefined || superseded} {...props(layout.overview)}>
          {report === undefined && error !== null ? (
            <div role="alert" {...props(styles.card, layout.wide)}>
              <Empty title="Couldn't read usage" body={error.message} action={refreshButton} />
            </div>
          ) : usage === undefined ? (
            <SpendBone />
          ) : empty === undefined ? (
            <div {...props(layout.slot, freshness)}>
              <SpendCard
                usage={usage}
                rangeLabel={windowLabel(shown)}
                priorLabel={priorLabel(shown)}
              />
            </div>
          ) : (
            <div {...props(styles.card, layout.wide, freshness)}>
              <Empty
                title={empty.title}
                body={empty.body}
                action={
                  empty.offerAllTime ? (
                    <Button variant="solid" tone="primary" onClick={() => setRange("all")}>
                      Show All Time
                    </Button>
                  ) : (
                    refreshButton
                  )
                }
              />
            </div>
          )}
          <LimitCards connection={connection} providers={modelsView?.providers ?? []} />
        </div>

        {report !== undefined && error !== null && (
          <Notice
            alert
            action={
              <Button variant="ghost" onClick={refresh}>
                Refresh Usage
              </Button>
            }
          >
            Showing the last good read, from {timeLabel(report.readAt)}. {error.message}
          </Notice>
        )}

        {usage !== undefined && empty === undefined && (
          <div aria-busy={superseded} {...props(styles.stack, freshness)}>
            <UsageFigures usage={usage} />

            <section aria-label="Models" {...props(settingsPatterns.section)}>
              <SectionHead title="Models">
                {usage.priced && (
                  <Segmented
                    label="Measure"
                    value={usage.measure}
                    options={MEASURES}
                    onChange={setMeasure}
                  />
                )}
                <Segmented label="Grain" value={grain} options={GRAINS} onChange={setGrain} />
              </SectionHead>
              <PinnedModel />
              <div {...props(styles.card)}>
                <ModelColumns usage={usage} />
              </div>
              <TopModels usage={usage} />
            </section>

            <section aria-label="Per model" {...props(settingsPatterns.section)}>
              <SectionHead title={showDetail.title}>
                <Segmented
                  label="Per model"
                  value={detail}
                  options={MODEL_DETAILS}
                  onChange={setDetail}
                />
              </SectionHead>
              <PinnedModel />
              <div {...props(styles.card)}>
                <ModelTable usage={usage} detail={detail} />
              </div>
            </section>

            <section aria-label="Where it went" {...props(settingsPatterns.section)}>
              <SectionHead title="Where it went">
                <Segmented label="Split by" value={split} options={SPLITS} onChange={setSplit} />
              </SectionHead>
              <ShareRows
                key={split}
                rows={split === "folders" ? usage.folders : usage.chatRows}
                noun={splitOption.noun}
              />
            </section>
          </div>
        )}
      </div>
    </UsageFocusContext>
  );
}

function Segmented<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly { readonly value: Value; readonly label: string }[];
  readonly onChange: (value: Value) => void;
}): ReactElement {
  return (
    <Tabs.Root
      variant="segmented"
      value={value}
      onValueChange={(next) => {
        const option = options.find((candidate) => candidate.value === next);

        if (option !== undefined) onChange(option.value);
      }}
    >
      <Tabs.List aria-label={label}>
        {options.map((option) => (
          <Tabs.Tab key={option.value} value={option.value}>
            {option.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}
