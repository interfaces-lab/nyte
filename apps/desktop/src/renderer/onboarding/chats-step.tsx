import type { ImportsSession } from "@nyte-ai/sdk/server";
import { Sparkline } from "@nyte-ai/ui/chart";
import { Card } from "@nyte-ai/ui/card";
import { CheckboxField } from "@nyte-ai/ui/checkbox";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Switch } from "@nyte-ai/ui/switch";
import { Tabs } from "@nyte-ai/ui/tabs";
import { Text } from "@nyte-ai/ui/text";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { providerIcon } from "../models/picker-state.ts";
import { SettingsRow, SettingsSection } from "../settings/rows.tsx";
import { settingsStyles } from "../settings/settings.stylex.ts";
import { ago } from "../settings/updates.tsx";
import { settings } from "../theme/schema.stylex.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { AGENT_NAMES, DAY, foldersIn, RANGES } from "./imports.ts";
import type { Picks, Range } from "./imports.ts";
import { Page } from "./page.tsx";

const count = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** The chats on this Mac to bring in, by agent and by folder, laid out as a Settings page. */
export function ChatsStep({
  sessions,
  at,
  picks,
  onChange,
}: {
  readonly sessions: readonly ImportsSession[];
  readonly at: number;
  readonly picks: Picks;
  readonly onChange: (picks: Picks) => void;
}): ReactElement {
  const continuable = sessions.filter((session) => session.continuable);
  const stuck = sessions.filter((session) => !session.continuable);
  const folders = foldersIn(continuable, picks, at);
  const agents = [...new Set(continuable.map((session) => session.provider))];
  const agentName = (provider: string): string => AGENT_NAMES.get(provider) ?? provider;
  const lead = `${agents.map(agentName).join(" and ")} kept ${count(continuable.length, "chat", "chats")} in ${count(new Set(continuable.map((session) => session.folder)).size, "folder", "folders")} on this Mac in the last 30 days. Bring them in to go on with any of them here. The originals stay where they are.`;
  const flip = (set: ReadonlySet<string>, key: string, on: boolean): ReadonlySet<string> => {
    const next = new Set(set);

    if (on) next.delete(key);
    else next.add(key);

    return next;
  };

  return (
    <Page title="Bring in your chats" lead={lead}>
      <SettingsSection title="Agents">
        {agents.map((provider) => (
          <SettingsRow
            key={provider}
            title={
              <span {...props(styles.agent)}>
                <Icon name={providerIcon(provider)} size="sm" />
                {agentName(provider)}
              </span>
            }
            description={count(
              continuable.filter(
                (session) =>
                  session.provider === provider && session.updated_at >= at - picks.range * DAY,
              ).length,
              "chat",
              "chats",
            )}
          >
            <Switch
              label={`Bring in ${agentName(provider)} chats`}
              checked={!picks.off.has(provider)}
              onCheckedChange={(on) => onChange({ ...picks, off: flip(picks.off, provider, on) })}
            />
          </SettingsRow>
        ))}
      </SettingsSection>
      <section {...props(settingsPatterns.section)}>
        <div {...props(settingsStyles.titleRow)}>
          <h2 {...props(text.base, settingsPatterns.sectionTitle)}>Folders</h2>
          <Tabs.Root
            variant="segmented"
            value={picks.range}
            onValueChange={(range: Range) => onChange({ ...picks, range })}
          >
            <Tabs.List aria-label="How far back">
              {RANGES.map((range) => (
                <Tabs.Tab key={range} value={range}>
                  {range} days
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs.Root>
        </div>
        {folders.length === 0 ? (
          <p {...props(text.sm, settingsPatterns.note, styles.pad)}>No chats in this range.</p>
        ) : (
          <Card variant="filled" padding={0} gap={0} xstyle={settingsPatterns.groupClip}>
            {folders.map((folder) => {
              const on = !picks.left.has(folder.path);

              return (
                <div
                  key={folder.path}
                  title={folder.path}
                  data-folder={folder.path}
                  {...props(
                    settingsPatterns.rowRule,
                    settingsPatterns.row,
                    settingsPatterns.rowMinHeight,
                    styles.folder,
                  )}
                >
                  <CheckboxField
                    label={folder.name}
                    description={`Active ${ago(new Date(folder.last).toISOString(), at) ?? ""}`}
                    checked={on}
                    onCheckedChange={(checked) =>
                      onChange({ ...picks, left: flip(picks.left, folder.path, checked) })
                    }
                    xstyle={styles.field}
                  />
                  <Sparkline values={folder.nights} width={96} height={20} />
                  <Text tabular tone={on ? "primary" : "tertiary"} xstyle={styles.count}>
                    {folder.sessions.length}
                  </Text>
                </div>
              );
            })}
          </Card>
        )}
        {stuck.length > 0 && (
          <Collapsible.Root>
            <Collapsible.Trigger xstyle={styles.disclosure}>
              <Collapsible.Chevron />
              {count(stuck.length, "chat", "chats")} left out
            </Collapsible.Trigger>
            <Collapsible.Panel>
              <p {...props(text.sm, settingsPatterns.note, styles.pad)}>
                They ran in folders that are gone, in temporary folders, or in Nyte&rsquo;s own
                handoffs, so they can&rsquo;t go on here.
              </p>
            </Collapsible.Panel>
          </Collapsible.Root>
        )}
      </section>
    </Page>
  );
}

const styles = create({
  agent: { display: "inline-flex", alignItems: "center", gap: space.s2 },
  folder: { flexWrap: "nowrap" },
  field: { flex: 1, minWidth: 0 },
  count: { minWidth: space.s8, textAlign: "end" },
  disclosure: { marginInlineStart: space.s1, color: role.contentSecondary },
  pad: { paddingInline: settings.rowPaddingInline },
});
