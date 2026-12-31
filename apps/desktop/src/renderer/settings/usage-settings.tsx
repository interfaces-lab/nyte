import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { props } from "@stylexjs/stylex";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
// oxlint-disable-next-line no-restricted-imports -- the compiler widens deriveUsage to every later call that reads it, so a hover or tab switch would re-derive the report
import { useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { persisted, usePersisted } from "../lib/persisted.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { PlanLimits } from "./limits.tsx";
import { toSnapshot, useUsageReport } from "./usage-data.ts";
import type { UsageQueryView } from "./usage-data.ts";
import { TopModels } from "./usage-models.tsx";
import { Empty, Notice, PinnedModel, SectionHead, UsageFocusContext } from "./usage-parts.tsx";
import type { UsageFocus } from "./usage-parts.tsx";
import { usageStyles as styles } from "./usage-settings.stylex.ts";
import { SpendBone, SpendCard } from "./usage-spend.tsx";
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

/** The figures of the range chosen for the Usage page. */
export function useUsage(connection: Connection): UsageQueryView {
  const [range] = useUsageRange();

  return useUsageReport(connection, usageWindow(range, useNowMinute()));
}

export function UsageSettings({
  connection,
  usage: { read, superseded, error, isFetching, refresh },
  modelsView,
  workspaces,
  away,
}: {
  readonly connection: Connection;
  readonly usage: UsageQueryView;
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

  const report = useMemo(
    () => (read === undefined ? undefined : toSnapshot(read, workspaces)),
    [read, workspaces],
  );

  const shown = read?.window ?? usageWindow(range, openedAt);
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
            modelsView,
          }),
    [read, report, grain, measure, modelsView],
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

        <PlanLimits connection={connection} providers={modelsView?.providers ?? []} />

        <section
          aria-label="Spend"
          aria-busy={report === undefined || superseded}
          {...props(settingsPatterns.section)}
        >
          <SectionHead title="Spend">
            {usage !== undefined && empty === undefined && (
              <>
                {usage.priced && (
                  <Segmented
                    label="Measure"
                    value={usage.measure}
                    options={MEASURES}
                    onChange={setMeasure}
                  />
                )}
                <Segmented label="Grain" value={grain} options={GRAINS} onChange={setGrain} />
              </>
            )}
          </SectionHead>
          {report === undefined && error !== null ? (
            <div role="alert" {...props(styles.card)}>
              <Empty title="Couldn't read usage" body={error.message} action={refreshButton} />
            </div>
          ) : usage === undefined ? (
            <SpendBone />
          ) : empty === undefined ? (
            <div {...props(styles.stack, freshness)}>
              <PinnedModel />
              <SpendCard
                usage={usage}
                rangeLabel={windowLabel(shown)}
                priorLabel={priorLabel(shown)}
              />
            </div>
          ) : (
            <div {...props(styles.card, freshness)}>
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
        </section>

        {report !== undefined && error !== null && (
          <Notice
            alert
            action={
              <Button variant="ghost" onClick={refresh}>
                Refresh Usage
              </Button>
            }
          >
            Last updated at {timeLabel(report.readAt)}. {error.message}
          </Notice>
        )}

        {usage !== undefined && empty === undefined && (
          <div aria-busy={superseded} {...props(styles.stack, freshness)}>
            <section aria-label="Models" {...props(settingsPatterns.section)}>
              <SectionHead title="Models" />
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

            <section aria-label="Breakdown" {...props(settingsPatterns.section)}>
              <SectionHead title="Breakdown">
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
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(values) => {
        const option = options.find((candidate) => candidate.value === values.at(-1));

        if (option !== undefined) onChange(option.value);
      }}
    >
      {options.map((option) => (
        <Toggle key={option.value} value={option.value} size="sm">
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
