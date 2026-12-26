import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import type { SecretsSecret } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { useLate } from "../lib/use-late.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { settings } from "../theme/schema.stylex.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { ROW_MARK, SettingsSection } from "./rows.tsx";
import { errorMessage } from "../../shared/error-message.ts";

const NARROW = "@container (max-width: 500px)";

const SAVED_AT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function SavedSecretsSection({
  connection,
}: {
  readonly connection: Connection;
}): ReactElement {
  const [saved, setSaved] = useState<readonly SecretsSecret[] | undefined>(undefined);

  const read = (): void =>
    void connection.call("secrets.list", {}).then(
      (listed) => setSaved(listed.secrets),
      (cause: unknown) => toast.add({ type: "error", title: errorMessage(cause) }),
    );

  useMountEffect(read);

  const remove = useMutation({
    mutationFn: (name: string) => connection.call("secrets.remove", { name }),
    onSuccess: read,
    onError: (cause) => toast.add({ type: "error", title: errorMessage(cause) }),
  });

  const late = useLate();
  const open = useConnectionState(connection, (state) => state.kind === "open");
  const entries = (saved ?? []).toSorted((a, b) => a.name.localeCompare(b.name));

  return (
    <SettingsSection
      title="Saved for agents"
      description="Keys you pasted when an agent asked. Each is a private file only its commands read"
    >
      {(saved?.length === 0 || (saved === undefined && late)) && (
        <div role="status" {...ROW_MARK} {...props(settingsPatterns.rowRule, settingsPatterns.row)}>
          <span {...props(settingsPatterns.rowDescription)}>
            {saved !== undefined
              ? "No saved secrets"
              : open
                ? "Loading…"
                : "Can’t reach the Nyte server"}
          </span>
        </div>
      )}
      {entries.map((secret) => (
        <ListRow
          key={secret.name}
          icon="key"
          name={secret.name}
          value={
            <span {...props(truncate, styles.value, styles.lifetime)}>
              {describeExpiry(
                secret.expires_at === undefined ? null : Date.parse(secret.expires_at),
              )}
              {secret.expires_at === undefined && (
                <span {...props(styles.lock)}>
                  <Icon name="warning" size="xs" />
                </span>
              )}
            </span>
          }
          folder={`Saved ${SAVED_AT.format(Date.parse(secret.updated_at))}`}
        >
          <Button
            iconOnly
            icon="trash"
            aria-label={`Remove ${secret.name}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate(secret.name)}
          />
        </ListRow>
      ))}
    </SettingsSection>
  );
}

function ListRow({
  icon,
  name,
  value,
  folder,
  children,
}: {
  readonly icon: IconName | undefined;
  readonly name: string;
  readonly value: ReactNode;
  readonly folder: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div {...ROW_MARK} {...props(settingsPatterns.rowRule, styles.variable)}>
      <span {...props(styles.name)}>
        {icon !== undefined && (
          <span {...props(styles.lock)}>
            <Icon name={icon} size="xs" />
          </span>
        )}
        <span {...props(truncate, styles.shrink)}>{name}</span>
      </span>
      {value}
      <span {...props(styles.folder)}>{folder}</span>
      <span {...props(styles.actions)}>{children}</span>
    </div>
  );
}

function describeExpiry(expiresAt: number | null): string {
  if (expiresAt === null) return "Never deletes";
  const hours = Math.floor((expiresAt - Date.now()) / 3_600_000);

  if (hours < 1) return "Deletes within an hour";

  if (hours < 48) return `Deletes in ${hours} ${hours === 1 ? "hour" : "hours"}`;

  return `Deletes in ${Math.floor(hours / 24)} days`;
}

const styles = create({
  variable: {
    display: "grid",
    gridTemplateColumns: { default: "minmax(0, 1fr) auto auto", [NARROW]: "minmax(0, 1fr) auto" },
    gridTemplateAreas: {
      default: '"name folder actions" "value folder actions"',
      [NARROW]: '"name actions" "value actions" "folder actions"',
    },
    alignItems: "center",
    columnGap: space.s4,
    rowGap: space.s0_5,
    padding: settings.rowPadding,
  },
  name: {
    gridArea: "name",
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    color: role.contentPrimary,
    fontFamily: type.fontMono,
    fontSize: type.fontCode,
    lineHeight: type.leadingBase,
    userSelect: "text",
  },
  value: {
    gridArea: "value",
    minWidth: 0,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  folder: {
    gridArea: "folder",
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingBase,
    whiteSpace: "nowrap",
  },
  actions: { gridArea: "actions", display: "flex", gap: space.s1 },
  lifetime: { display: "flex", alignItems: "center", gap: space.s1_5 },
  lock: { display: "inline-flex", flexShrink: 0, color: role.contentSecondary },
  shrink: { minWidth: 0 },
});
