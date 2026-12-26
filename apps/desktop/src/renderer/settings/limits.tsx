import { Button } from "@nyte-ai/ui/button";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { planLimits } from "@nyte-ai/sdk/view";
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
import { settings } from "../theme/schema.stylex.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { ago } from "./updates.tsx";

const STALE_MS = 10 * 60_000;

const focusRing = focus.ringInset;

const figure = { fontVariantNumeric: "tabular-nums" } as const;

const styles = create({
  cards: { display: "flex", flexWrap: "wrap", gap: settings.cardGap },
  card: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    padding: settings.rowPaddingInline,
    borderRadius: radius.card,
    backgroundColor: role.bgMutedTranslucent,
  },
  account: { flex: "1 1 12rem", gap: space.s2 },
  head: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    color: role.contentTertiary,
  },
  name: { color: role.contentPrimary, fontWeight: type.weightMedium },
  plan: { flex: 1, minWidth: 0, overflowWrap: "anywhere" },
  icon: { flexShrink: 0, color: role.contentSecondary },
  meters: { display: "flex", flexDirection: "column", gap: space.s2 },
  meter: { display: "flex", flexDirection: "column", gap: space.s1 },
  line: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    columnGap: space.s1_5,
    minWidth: 0,
  },
  label: { color: role.contentSecondary, overflowWrap: "break-word" },
  reset: { ...figure, color: role.contentTertiary, whiteSpace: "nowrap" },
  value: {
    ...figure,
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    marginInlineStart: "auto",
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
    whiteSpace: "nowrap",
  },
  hot: { color: role.contentAccent },
  track: {
    position: "relative",
    display: "block",
    height: 4,
    overflow: "clip",
    borderRadius: 2,
    backgroundColor: role.fillTertiary,
  },
  fill: {
    position: "absolute",
    insetBlock: 0,
    insetInlineStart: 0,
    width: "100%",
    transformOrigin: "left center",
    backgroundColor: role.contentSecondary,
    transitionProperty: "transform",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  fillHot: { backgroundColor: role.chartSeries },
  message: { margin: 0, color: role.contentTertiary },
});

export function LimitCards({
  connection,
  providers,
}: {
  readonly connection: Connection;
  readonly providers: readonly ModelsProvider[];
}): ReactElement | null {
  const now = useNowMinute();
  const reread = useMutation({
    mutationFn: () => connection.call("models.refresh", {}),
    onError: (cause) =>
      toast.add({
        type: "error",
        title: "Couldn't refresh the plan limits.",
        description: errorMessage(cause),
      }),
  });

  const accounts = providers.flatMap((provider) => {
    const account = planLimits(provider, now);

    return account === null ? [] : [{ account, readAt: provider.limits?.observed_at ?? now }];
  });

  const refresh = (
    <Button
      variant="ghost"
      size="2xs"
      iconOnly
      icon="refresh"
      aria-label="Refresh Plan Limits"
      loading={reread.isPending}
      onClick={() => reread.mutate()}
    />
  );

  if (accounts.length === 0) return null;

  return (
    <div {...props(styles.cards)}>
      {accounts.map(({ account, readAt }, index) => (
        <AccountCard
          key={account.key}
          account={account}
          readAt={now - readAt < STALE_MS ? undefined : ago(new Date(readAt).toISOString(), now)}
          action={index === 0 ? refresh : null}
        />
      ))}
    </div>
  );
}

function AccountCard({
  account,
  readAt,
  action,
}: {
  readonly account: AccountLimits;
  readonly readAt: string | undefined;
  readonly action: ReactElement | null;
}): ReactElement {
  return (
    <section
      aria-label={`${account.name}${account.account === undefined ? "" : ` ${account.account}`} limits`}
      {...props(styles.card, styles.account)}
    >
      <span {...props(text.sm, styles.head)}>
        <Icon name={providerIcon(account.provider)} size="sm" {...props(styles.icon)} />
        <span {...props(styles.name)}>{account.name}</span>
        <span {...props(styles.plan)}>{account.account}</span>
        {action}
      </span>
      {account.message !== undefined && (
        <p {...props(text.xs, styles.message)}>{account.message}</p>
      )}
      {account.meters.length > 0 && (
        <div {...props(styles.meters)}>
          {account.meters.map((meter) => (
            <LimitMeterRow key={meter.key} meter={meter} account={account.name} />
          ))}
        </div>
      )}
      {readAt !== undefined && <p {...props(text.xs, styles.message)}>Last read {readAt}</p>}
    </section>
  );
}

function LimitMeterRow({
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
      {...props(styles.meter)}
    >
      <span {...props(text.sm, styles.line)}>
        <span {...props(styles.label)}>{meter.label}</span>
        {meter.resetsIn !== "" && (
          <Tooltip>
            <TooltipTrigger render={<span tabIndex={0} {...props(styles.reset, focusRing)} />}>
              {meter.resetsIn}
            </TooltipTrigger>
            <TooltipContent>{meter.resetsAt}</TooltipContent>
          </Tooltip>
        )}
        <span {...props(tone, styles.value, tone !== undefined && styles.hot)}>
          {tone !== undefined && <Icon name="warning" size="xs" />}
          {String(meter.used)}%
        </span>
      </span>
      <span aria-hidden="true" {...props(styles.track)}>
        <span
          {...props(tone, styles.fill, tone !== undefined && styles.fillHot)}
          style={{ transform: `scaleX(${String(Math.min(meter.used, 100) / 100)})` }}
        />
      </span>
    </div>
  );
}
