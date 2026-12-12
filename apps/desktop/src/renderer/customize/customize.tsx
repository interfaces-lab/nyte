import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ResourcesSkill as SkillInfo } from "@nyte-ai/sdk/server";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Tabs } from "@nyte-ai/ui/tabs";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { useFolderOrHomeCatalogFeed, useMcpFeed } from "../feeds/use-feed.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { settingsStyles as page } from "../settings/settings.stylex.ts";
import { ConnectionRow } from "../settings/connection-list.tsx";
import { McpServersTab, mcpNeedsAttention } from "./mcp.tsx";
import {
  Details,
  ExpandButton,
  ListLoading,
  Notice,
  PathActions,
  Section,
  Wide,
} from "./parts.tsx";
import { customizeDensity, customizeStyles as styles } from "./customize.stylex.ts";

export const CUSTOMIZE_TABS = [
  { id: "mcp", label: "MCP servers" },
  { id: "skills", label: "Skills" },
] as const;

export type CustomizeTab = (typeof CUSTOMIZE_TABS)[number]["id"];

interface SkillView {
  readonly info: SkillInfo;
  readonly path: string;
  readonly project: boolean;
}

function placeSkill(info: SkillInfo): SkillView {
  return { info, path: info.path, project: info.scope === "project" || info.scope === "ancestor" };
}

function matches(query: string, candidates: readonly string[]): boolean {
  return query === "" || candidates.some((candidate) => candidate.toLowerCase().includes(query));
}

function SkillRow({ skill }: { readonly skill: SkillView }): ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <ConnectionRow
      glyph={<Icon name="skills" size="md" />}
      title={skill.info.name}
      detail={skill.info.description === "" ? undefined : skill.info.description}
      control={
        <ExpandButton name={skill.info.name} open={open} onToggle={() => setOpen((was) => !was)} />
      }
      expansion={
        open ? (
          <Details>
            <Wide>
              <span {...props(styles.stack)}>
                <PathActions path={skill.path} />
              </span>
            </Wide>
          </Details>
        ) : undefined
      }
    />
  );
}

function SkillsTab({
  skills,
  term,
}: {
  readonly skills: readonly SkillView[];
  readonly term: string;
}): ReactElement {
  const project = skills.filter((skill) => skill.project);
  const yours = skills.filter((skill) => !skill.project);

  if (skills.length === 0) {
    return term === "" ? (
      <Notice>
        No skills yet. Add a folder with a SKILL.md to .agents/skills here or in your home folder.
      </Notice>
    ) : (
      <Notice>No skills match &ldquo;{term}&rdquo;</Notice>
    );
  }

  return (
    <>
      {project.length > 0 && (
        <Section
          title="This project"
          description="In .nyte/skills, .agents/skills or .gemini/skills"
        >
          {project.map((skill) => (
            <SkillRow key={skill.info.path} skill={skill} />
          ))}
        </Section>
      )}
      {yours.length > 0 && (
        <Section
          title="Yours"
          description="In ~/.nyte/skills, ~/.agents/skills or ~/.gemini/skills"
        >
          {yours.map((skill) => (
            <SkillRow key={skill.info.path} skill={skill} />
          ))}
        </Section>
      )}
    </>
  );
}

export function CustomizeSurface({
  connection,
  section,
  folder,
  onSection,
}: {
  readonly connection: Connection;
  readonly section: string | undefined;
  /** The folder whose skills show beside the home's: the chat's, when Customize was opened. */
  readonly folder: string | undefined;
  readonly onSection: (section: CustomizeTab) => void;
}): ReactElement {
  const [search, setSearch] = useState("");
  const term = search.trim();
  const query = term.toLowerCase();
  const tab = CUSTOMIZE_TABS.find((candidate) => candidate.id === section)?.id ?? "mcp";
  const mcp = useMcpFeed(connection);
  const catalog = useFolderOrHomeCatalogFeed(connection, folder);

  const servers = mcp.status === "ready" ? mcp.data.servers : undefined;
  const skills = catalog.status === "ready" ? catalog.data.skills.map(placeSkill) : undefined;

  const shown = {
    mcp: servers?.filter((server) => matches(query, [server.name, ...server.tools])),
    skills: skills?.filter((skill) => matches(query, [skill.info.name, skill.info.description])),
  } satisfies Record<CustomizeTab, readonly unknown[] | undefined>;

  const attention = {
    mcp: shown.mcp?.some(mcpNeedsAttention) ?? false,
    skills: false,
  } satisfies Record<CustomizeTab, boolean>;

  return (
    <div data-nyte-customize-surface {...props(customizeDensity, page.content)}>
      <div {...props(page.contentInner)}>
        <div {...props(styles.header)}>
          <div {...props(page.titleRow)}>
            <h1 {...props(settingsPatterns.pageTitle)}>Customize</h1>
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
                      {attention[candidate.id] && (
                        <>
                          <span aria-hidden="true" {...props(intent.warning, styles.attention)} />
                          <span {...props(srOnly)}>, needs attention</span>
                        </>
                      )}
                    </Tabs.Tab>
                  );
                })}
              </Tabs.List>
            </Tabs.Root>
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
          </div>
        </div>

        {tab === "mcp" &&
          (mcp.status === "error" ? (
            <Notice>Couldn&rsquo;t load MCP servers.</Notice>
          ) : shown.mcp === undefined ? (
            <ListLoading />
          ) : (
            <McpServersTab connection={connection} servers={shown.mcp} term={term} />
          ))}

        {tab === "skills" &&
          (catalog.status === "error" ? (
            <Notice>Couldn&rsquo;t list this folder&rsquo;s skills.</Notice>
          ) : shown.skills === undefined ? (
            <ListLoading />
          ) : (
            <SkillsTab skills={shown.skills} term={term} />
          ))}
      </div>
    </div>
  );
}
