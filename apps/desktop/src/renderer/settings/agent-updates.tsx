import type { Connection } from "@nyte-ai/sdk/connect";
import type { ProviderStatus } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Card } from "@nyte-ai/ui/card";
import { Icon } from "@nyte-ai/ui/icon";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { toast } from "@nyte-ai/ui/toast";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { shownHost, thisComputer } from "../lib/hosts-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { providerIcon } from "../models/picker-state.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { ConnectionRow } from "./connection-list.tsx";
import { modelsSettingsStyles as styles } from "./providers.stylex.ts";
import { CopyButton } from "./remote-share.tsx";

type AgentUpdate = NonNullable<ProviderStatus["update"]>;

function useAgentUpdate(connection: Connection) {
  return useMutation({
    mutationFn: async (agent: ProviderStatus) => ({
      agent,
      ...(await connection.call("models.update_agent", { provider: agent.id })),
    }),
    onSuccess: ({ agent, version }) => {
      if (version === undefined) return;
      toast.add({
        type: "success",
        title: `Updated ${agent.name} to ${version}`,
        description: "Applies to new messages.",
      });
    },
    onError: (error: Error, agent) =>
      toast.add({
        type: "error",
        title: `Couldn’t update ${agent.name}.`,
        description: error.message,
      }),
  });
}

/** What the update is doing or why it failed, and `before` until one is asked for. */
export function AgentUpdateDetail({
  update: { state, message },
  before,
}: {
  readonly update: AgentUpdate;
  readonly before: string;
}): ReactElement {
  return state === "failed" ? (
    <span role="alert" {...props(intent.danger, styles.alert)}>
      {message}
    </span>
  ) : (
    <span role="status">{message ?? before}</span>
  );
}

export function AgentUpdateControl({
  connection,
  agent,
  update,
}: {
  readonly connection: Connection;
  readonly agent: ProviderStatus;
  readonly update: AgentUpdate;
}): ReactElement {
  const start = useAgentUpdate(connection);

  if (update.runs !== true) {
    return <CopyButton label="Update command" value={update.command} text="Copy Command" />;
  }

  return (
    <Button
      variant="outline"
      loading={start.isPending || update.state === "waiting" || update.state === "running"}
      onClick={() => start.mutate(agent)}
    >
      {update.state === "failed" ? "Try Again" : "Update"}
      <span {...props(srOnly)}> {agent.name}</span>
    </Button>
  );
}

/** The agents on the shown host that are behind. Its server updates them, whichever machine asks. */
export function AgentUpdates({
  connection,
  agents,
}: {
  readonly connection: Connection;
  readonly agents: readonly ProviderStatus[];
}): ReactElement | null {
  const start = useAgentUpdate(connection);
  const host = shownHost()?.name ?? thisComputer();

  if (agents.length === 0) return null;

  return (
    <section aria-label="Agent updates" {...props(settingsPatterns.section)}>
      <div {...props(styles.sectionBar)}>
        <div {...props(settingsPatterns.sectionHeader, styles.sectionBarTitle)}>
          <h2 {...props(text.base, settingsPatterns.sectionTitle)}>Agent Updates</h2>
        </div>
        {agents.length > 1 && (
          <Button
            variant="outline"
            onClick={() => {
              for (const agent of agents) if (agent.update?.runs === true) start.mutate(agent);
            }}
          >
            Update All
          </Button>
        )}
      </div>
      <Card variant="filled" padding={0} gap={0} xstyle={settingsPatterns.groupClip}>
        {agents.map(
          (agent) =>
            agent.update !== undefined && (
              <ConnectionRow
                key={agent.id}
                glyph={<Icon name={providerIcon(agent.id)} size="lg" />}
                title={<span {...props(styles.providerTitle)}>{agent.name}</span>}
                detail={
                  <AgentUpdateDetail
                    update={agent.update}
                    before={`${agent.version ?? ""} to ${agent.update.latest}${
                      agent.update.runs === true ? "" : `. Run the command on ${host}`
                    }`}
                  />
                }
                control={
                  <AgentUpdateControl connection={connection} agent={agent} update={agent.update} />
                }
              />
            ),
        )}
      </Card>
    </section>
  );
}
