import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPView, ResourcesCatalog } from "@nyte-ai/sdk/server";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Tabs } from "@nyte-ai/ui/tabs";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openFile } from "../workbench/commands.ts";
import { WorkbenchStage } from "../workbench/workbench-stage.tsx";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { settingsStyles as page } from "../settings/settings.stylex.ts";
import { McpServersTab, mcpNeedsAttention } from "./mcp.tsx";
import { McpServerDialog } from "./mcp-dialog.tsx";
import { Empty, ListLoading } from "./parts.tsx";
import { NewSkillDialog, newSkillPlaces } from "./skill-dialog.tsx";
import { skillGroups } from "./skill-places.ts";
import type { SkillAnchors } from "./skill-places.ts";
import { SkillsTab } from "./skills.tsx";
import { customizeDensity, customizeStyles as styles } from "./customize.stylex.ts";

const CUSTOMIZE_TABS = [
  { id: "mcp", label: "MCP servers" },
  { id: "skills", label: "Skills" },
] as const;

export type CustomizeTab = (typeof CUSTOMIZE_TABS)[number]["id"];

type CustomizeDialog =
  | { readonly kind: "add-server" }
  | { readonly kind: "edit-server"; readonly name: string }
  | { readonly kind: "new-skill" };

function matches(query: string, candidates: readonly (string | undefined)[]): boolean {
  return (
    query === "" ||
    candidates.some((candidate) => candidate?.toLowerCase().includes(query) === true)
  );
}

/**
 * The Customize page: the MCP servers and skills Nyte loads, with a search and a tab for each.
 * `section` is the tab shown, and `onSection` reports the one picked.
 */
export function CustomizeSurface({
  connection,
  section,
  folder,
  onSection,
  onClose,
}: {
  readonly connection: Connection;
  readonly section: string | undefined;
  /** The folder whose skills show beside the home's: the chat's, when Customize was opened. */
  readonly folder: string | undefined;
  readonly onSection: (section: CustomizeTab) => void;
  /** Goes back to the chat panes, as they were. */
  readonly onClose: () => void;
}): ReactElement {
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<CustomizeDialog | undefined>();
  const [editorView, setEditorView] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);
  const bridge = getShellBridge();
  const term = search.trim();
  const query = term.toLowerCase();
  const tab = CUSTOMIZE_TABS.find((candidate) => candidate.id === section)?.id ?? "mcp";

  const mcp = useSnapshotFeed<{ readonly servers: readonly ExtensionsMCPView[] }>(
    `mcp.watch#${String(attempt)}`,
    (signal) => connection.watch("mcp.watch", {}, { signal }),
    [connection],
  );
  const catalog = useSnapshotFeed<ResourcesCatalog>(
    `catalog.watch:${folder ?? "~"}#${String(attempt)}`,
    (signal) =>
      connection.watch("catalog.watch", folder === undefined ? {} : { folder }, { signal }),
    [connection, folder],
  );

  const servers = mcp.status === "ready" ? mcp.data.servers : undefined;
  const ready = catalog.status === "ready" ? catalog.data : undefined;
  const anchors: SkillAnchors = { home: ready?.home, folder };
  const allGroups = ready === undefined ? [] : skillGroups(ready.skills);

  const shown = {
    mcp: servers?.filter((server) =>
      matches(query, [server.name, server.url, server.command, ...(server.args ?? [])]),
    ),
    skills: ready?.skills.filter((skill) => matches(query, [skill.name, skill.description])),
  } satisfies Record<CustomizeTab, readonly unknown[] | undefined>;

  const openInEditor = (path: string, root: string): void => {
    const view = folder ?? root;

    setEditorView(view);
    openFile(view, path);
  };
  const canCreateSkill = newSkillPlaces(allGroups, anchors).length > 0;
  const editing =
    dialog?.kind === "edit-server"
      ? servers?.find((server) => server.name === dialog.name)
      : undefined;
  const retry = (): void => setAttempt((was) => was + 1);

  return (
    <div {...props(styles.stage)}>
      <WorkbenchStage
        connection={connection}
        folder={editorView}
        runs={undefined}
        mac={bridge.platform === "darwin"}
      >
        <div data-nyte-customize-surface {...props(customizeDensity, page.content)}>
          <div {...props(page.contentInner)}>
            <div {...props(styles.header)}>
              <div {...props(page.titleRow)}>
                <h1 {...props(settingsPatterns.pageTitle)}>Customize</h1>
                <Button iconOnly icon="x" aria-label="Close Customize" onClick={onClose} />
              </div>
              <div {...props(styles.toolbar)}>
                <Tabs.Root
                  variant="pill"
                  value={tab}
                  onValueChange={(value) => {
                    const next = CUSTOMIZE_TABS.find((candidate) => candidate.id === value);

                    if (next !== undefined) onSection(next.id);
                  }}
                >
                  <Tabs.List aria-label="Customize">
                    {CUSTOMIZE_TABS.map((candidate) => {
                      const count = shown[candidate.id]?.length;

                      return (
                        <Tabs.Tab key={candidate.id} value={candidate.id}>
                          {candidate.label}
                          {count !== undefined && <span {...props(styles.count)}>{count}</span>}
                          {candidate.id === "mcp" && shown.mcp?.some(mcpNeedsAttention) && (
                            <>
                              <span
                                aria-hidden="true"
                                {...props(intent.warning, styles.attention)}
                              />
                              <span {...props(srOnly)}>, needs attention</span>
                            </>
                          )}
                        </Tabs.Tab>
                      );
                    })}
                  </Tabs.List>
                </Tabs.Root>
                <div {...props(styles.toolbarEnd)}>
                  <InputGroup variant="quiet" xstyle={styles.search}>
                    <span {...props(styles.searchIcon)}>
                      <Icon name="search" size="sm" />
                    </span>
                    <Input
                      type="search"
                      aria-label="Search Customize"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="Search"
                      value={search}
                      onValueChange={setSearch}
                    />
                  </InputGroup>
                  {tab === "mcp" ? (
                    <Button
                      variant="solid"
                      tone="primary"
                      icon="plus"
                      disabled={servers === undefined}
                      onClick={() => setDialog({ kind: "add-server" })}
                    >
                      Add Server
                    </Button>
                  ) : (
                    <Button
                      variant="solid"
                      tone="primary"
                      icon="plus"
                      disabled={!canCreateSkill}
                      disabledReason={
                        ready === undefined ? undefined : "Nyte doesn't know where to save it."
                      }
                      onClick={() => setDialog({ kind: "new-skill" })}
                    >
                      New Skill
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {tab === "mcp" &&
              (mcp.status === "error" ? (
                <Empty
                  alert
                  title={"Couldn\u2019t load MCP servers."}
                  action={
                    <Button size="sm" variant="outline" onClick={retry}>
                      Try Again
                    </Button>
                  }
                >
                  {mcp.message}
                </Empty>
              ) : shown.mcp === undefined ? (
                <ListLoading />
              ) : (
                <McpServersTab
                  connection={connection}
                  servers={shown.mcp}
                  term={term}
                  onEdit={(name) => setDialog({ kind: "edit-server", name })}
                />
              ))}

            {tab === "skills" &&
              (catalog.status === "error" ? (
                <Empty
                  alert
                  title={"Couldn\u2019t list skills."}
                  action={
                    <Button size="sm" variant="outline" onClick={retry}>
                      Try Again
                    </Button>
                  }
                >
                  {catalog.message}
                </Empty>
              ) : ready === undefined || shown.skills === undefined ? (
                <ListLoading />
              ) : (
                <SkillsTab
                  connection={connection}
                  groups={skillGroups(shown.skills)}
                  anchors={anchors}
                  trusted={ready.trusted}
                  term={term}
                  onOpen={openInEditor}
                />
              ))}
          </div>
        </div>
      </WorkbenchStage>

      {(dialog?.kind === "add-server" || editing !== undefined) && servers !== undefined && (
        <McpServerDialog
          key={editing?.name ?? "add"}
          connection={connection}
          servers={servers}
          editing={editing}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog?.kind === "new-skill" && (
        <NewSkillDialog
          connection={connection}
          groups={allGroups}
          anchors={anchors}
          onCreated={openInEditor}
          onClose={() => setDialog(undefined)}
        />
      )}
    </div>
  );
}
