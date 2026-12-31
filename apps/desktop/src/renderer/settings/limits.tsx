import { Button } from "@nyte-ai/ui/button";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { useConnectionState } from "@nyte-ai/sdk/react";
import { planAccounts } from "@nyte-ai/sdk/view";
import type { AccountLimits, LimitMeter } from "@nyte-ai/sdk/view";
import { Icon } from "@nyte-ai/ui/icon";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { toast } from "@nyte-ai/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { useMutation } from "../lib/use-mutation.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { providerIcon } from "../models/picker-state.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { ago } from "./updates.tsx";
import { SectionHead } from "./usage-parts.tsx";
import { usageStyles } from "./usage-settings.stylex.ts";

const STALE_MS = 10 * 60_000;

const figure = { fontVariantNumeric: "tabular-nums" } as const;

const styles = create({
  table: {
    display: "grid",
    gridTemplateColumns: "minmax(5rem, max-content) minmax(3rem, 1fr) max-content max-content",
    columnGap: space.s4,
    rowGap: space.s3,
  },
  group: {
    display: "grid",
    gridColumn: "1 / -1",
    gridTemplateColumns: "subgrid",
    rowGap: space.s1_5,
    paddingBlockStart: { default: space.s3, ":first-child": 0 },
    borderBlockStartWidth: { default: 1, ":first-child": 0 },
    borderBlockStartStyle: "solid",
    borderBlockStartColor: role.strokeQuaternary,
  },
  head: {
    display: "flex",
    alignItems: "center",
    gridColumn: "1 / -1",
    gap: space.s1_5,
    minWidth: 0,
    color: role.contentTertiary,
  },
  icon: { flexShrink: 0, color: role.contentSecondary },
  name: { flexShrink: 0, color: role.contentPrimary, fontWeight: type.weightMedium },
  plan: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  read: { ...figure, flexShrink: 0, marginInlineStart: "auto", whiteSpace: "nowrap" },
  meter: {
    display: "grid",
    gridColumn: "1 / -1",
    gridTemplateColumns: "subgrid",
    alignItems: "center",
  },
  label: { minWidth: 0, color: role.contentSecondary, overflowWrap: "break-word" },
  bar: { position: "relative", display: "flex", alignItems: "center", height: 12 },
  track: {
    position: "relative",
    flex: 1,
    height: 4,
    overflow: "clip",
    borderRadius: radius.pill,
    backgroundColor: role.fillTertiary,
  },
  fill: {
    position: "absolute",
    insetBlock: 0,
    insetInlineStart: 0,
    width: "100%",
    transformOrigin: "left center",
    backgroundColor: role.bgInteractiveStrong,
    transitionProperty: "transform",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  fillHot: { backgroundColor: role.chartSeries },
  tick: {
    position: "absolute",
    insetBlock: 1,
    width: 1.5,
    transform: "translateX(-50%)",
    borderRadius: radius.pill,
    backgroundColor: role.contentPrimary,
  },
  value: {
    ...figure,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s1,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
    whiteSpace: "nowrap",
  },
  hot: { color: role.contentAccent },
  reset: { ...figure, justifySelf: "end", color: role.contentTertiary, whiteSpace: "nowrap" },
  message: { gridColumn: "1 / -1", margin: 0, color: role.contentTertiary },
});

/** Every plan's windows in one table, a plan read by two providers shown once. */
export function PlanLimits({
  connection,
  providers,
}: {
  readonly connection: Connection;
  readonly providers: readonly ModelsProvider[];
}): ReactElement | null {
  const now = useNowMinute();
  const rereads = useConnectionState(connection, () =>
    connection.supports("models.refresh_limits"),
  );
  const reread = useMutation({
    mutationFn: () => connection.call("models.refresh_limits", {}),
    onError: (cause) =>
      toast.add({
        type: "error",
        title: "Couldn't refresh the plan limits.",
        description: errorMessage(cause),
      }),
  });

  const accounts = planAccounts(providers, now);

  if (accounts.length === 0) return null;

  return (
    <section aria-label="Plan limits" {...props(settingsPatterns.section)}>
      <SectionHead title="Plan limits">
        <Button
          variant="ghost"
          size="2xs"
          iconOnly
          icon="refresh"
          aria-label="Refresh Plan Limits"
          disabled={!rereads}
          loading={reread.isPending}
          onClick={() => reread.mutate()}
        />
      </SectionHead>
      <div {...props(usageStyles.card, styles.table)}>
        {accounts.map((account) => (
          <AccountRows
            key={account.key}
            account={account}
            readAt={
              now - account.readAt < STALE_MS
                ? undefined
                : ago(new Date(account.readAt).toISOString(), now)
            }
          />
        ))}
      </div>
    </section>
  );
}

function AccountRows({
  account,
  readAt,
}: {
  readonly account: AccountLimits;
  readonly readAt: string | undefined;
}): ReactElement {
  return (
    <div
      role="group"
      aria-label={`${account.name}${account.account === undefined ? "" : ` ${account.account}`} limits`}
      {...props(styles.group)}
    >
      <span {...props(text.sm, styles.head)}>
        <Icon name={providerIcon(account.provider)} size="sm" {...props(styles.icon)} />
        <span {...props(styles.name)}>{account.name}</span>
        {account.account !== undefined && <span {...props(styles.plan)}>{account.account}</span>}
        {readAt !== undefined && <span {...props(text.xs, styles.read)}>Last read {readAt}</span>}
      </span>
      {account.message !== undefined && (
        <p {...props(text.xs, styles.message)}>{account.message}</p>
      )}
      {account.meters.map((meter) => (
        <MeterRow key={meter.key} meter={meter} account={account.name} />
      ))}
    </div>
  );
}

function MeterRow({
  meter,
  account,
}: {
  readonly meter: LimitMeter;
  readonly account: string;
}): ReactElement {
  const tone = meter.used >= 90 ? intent.danger : meter.used >= 70 ? intent.warning : undefined;

  return (
    <div
      role="meter"
      aria-label={`${account} ${meter.label}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={meter.used}
      aria-valuetext={`${String(meter.used)}% used${tone === undefined ? "" : ", near the limit"}. ${meter.resetsAt}`}
      {...props(text.sm, styles.meter)}
    >
      <span {...props(styles.label)}>{meter.label}</span>
      <span aria-hidden="true" {...props(styles.bar)}>
        <span {...props(styles.track)}>
          <span
            {...props(tone, styles.fill, tone !== undefined && styles.fillHot)}
            style={{ transform: `scaleX(${String(Math.min(meter.used, 100) / 100)})` }}
          />
        </span>
        {meter.elapsed !== undefined && (
          <span {...props(styles.tick)} style={{ insetInlineStart: `${String(meter.elapsed)}%` }} />
        )}
      </span>
      <span {...props(tone, styles.value, tone !== undefined && styles.hot)}>
        {tone !== undefined && <Icon name="warning" size="xs" />}
        {String(meter.used)}%
      </span>
      {meter.resetsIn === "" ? (
        <span />
      ) : (
        <Tooltip>
          <TooltipTrigger render={<span tabIndex={0} {...props(styles.reset, focus.ringInset)} />}>
            {meter.resetsIn}
          </TooltipTrigger>
          <TooltipContent>{meter.resetsAt}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
