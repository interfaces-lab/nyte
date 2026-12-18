import { Link } from "expo-router";
import { css } from "react-strict-dom";
import type { WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { Glyph } from "../ui/glyph.tsx";
import { Disclosure, Row } from "../ui/row.tsx";
import { useTerminalActions, useTerminals } from "./terminal-actions.ts";
import type { TerminalActions } from "./terminal-actions.ts";
import { terminalsHref, terminalsIn, terminalsSummary } from "./terminal-list.ts";
import { Text } from "@nyte-ai/ui/text";

/**
 * A folder page's way into its terminals: "Terminals", with how many run and how many exited, opens
 * the folder's list. Hold it for New Terminal, which starts a shell in the folder and opens it.
 */
export function FolderTerminalsRow({
  workspace,
  workspaces,
}: {
  workspace: WorkspacesWorkspace;
  workspaces: readonly WorkspacesWorkspace[];
}) {
  const feed = useTerminals();
  const actions = useTerminalActions();
  const scope = { kind: "folder", workspace: workspace.id } as const;
  const summary =
    feed.status === "ready"
      ? terminalsSummary(terminalsIn(feed.data.terminals, scope, workspaces))
      : undefined;

  return (
    <Row
      inset="composer"
      href={terminalsHref(scope)}
      menu={workspace.exists ? newTerminalMenu(workspace.path, actions) : undefined}
      accessibilityLabel={["Terminals", summary].filter(Boolean).join(", ")}
      leading={<Glyph name="apple.terminal" tone="secondaryLabel" />}
      label="Terminals"
      description={
        summary === undefined ? undefined : (
          <Text size="base" tone="secondary" tabular style={styles.clamp}>
            {summary}
          </Text>
        )
      }
      trailing={<Disclosure />}
      separator={false}
    />
  );
}

// WARNING: a function, not a component: `Link` keeps only a child whose type is exactly `Link.Menu`.
function newTerminalMenu(folder: string, actions: TerminalActions) {
  return (
    <Link.Menu>
      <Link.MenuAction icon="plus" onPress={() => actions.start({ folder })}>
        New Terminal
      </Link.MenuAction>
    </Link.Menu>
  );
}

const styles = css.create({
  clamp: { lineClamp: 1, textAlign: "start" },
});
