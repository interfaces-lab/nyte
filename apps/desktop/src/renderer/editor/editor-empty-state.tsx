import { create, props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import { searchPaths } from "@nyte-ai/sdk/view";
import type { WorktreeFile } from "@nyte-ai/sdk/view";
import { EmptyState } from "@nyte-ai/ui/empty-state";
import { Icon } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { treeStatus } from "../workbench/tree-theme.ts";

const MATCH_LIMIT = 50;

export function EditorEmptyState({
  files,
  loading,
  changes,
  explorerVisible,
  onOpen,
  onShowExplorer,
  onSearch,
  searchKeys,
}: {
  readonly files: readonly string[];
  readonly loading: boolean;
  readonly changes: readonly WorktreeFile[];
  readonly explorerVisible: boolean;
  readonly onOpen: (path: string) => void;
  readonly onShowExplorer: () => void;
  readonly onSearch: () => void;
  readonly searchKeys: readonly string[];
}): ReactElement {
  const id = useId();
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const needle = query.trim().toLocaleLowerCase();

  const matches = needle === "" ? [] : searchPaths(files, needle, MATCH_LIMIT);
  const active = Math.min(highlight, matches.length - 1);

  return (
    <div {...props(styles.root)}>
      <EmptyState>
        <InputGroup>
          <Icon name="search" size="md" />
          <Input
            autoFocus
            aria-label="Go to file"
            placeholder="Go to file…"
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls={`${id}-matches`}
            aria-activedescendant={active < 0 ? undefined : `${id}-match-${active}`}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlight(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") setQuery("");

              if (matches.length === 0) return;

              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                const next = (active + step + matches.length) % matches.length;
                setHighlight(next);

                document
                  .getElementById(`${id}-match-${next}`)
                  ?.scrollIntoView({ block: "nearest" });
              }

              const match = matches[active];

              if (event.key === "Enter" && match !== undefined) onOpen(match);
            }}
          />
        </InputGroup>

        {needle !== "" ? (
          matches.length === 0 ? (
            <p role="status" {...props(styles.noMatch)}>
              {loading ? "Loading files…" : `No files match “${query.trim()}”`}
            </p>
          ) : (
            <div id={`${id}-matches`} role="listbox" aria-label="Files">
              {matches.map((path, index) => (
                <Row key={path} interactive selected={index === active}>
                  <Row.Primary
                    id={`${id}-match-${index}`}
                    role="option"
                    aria-selected={index === active}
                    tabIndex={-1}
                    onClick={() => onOpen(path)}
                    onPointerMove={() => setHighlight(index)}
                  >
                    <FileLabel path={path} />
                  </Row.Primary>
                </Row>
              ))}
            </div>
          )
        ) : (
          <div {...props(styles.sections)}>
            <EmptyState.Section title="Start">
              {!explorerVisible && (
                <Row interactive>
                  <Row.Primary onClick={onShowExplorer}>
                    <Row.Leading>
                      <Icon name="folder-open" size="md" />
                    </Row.Leading>
                    <Row.Label>Show Explorer</Row.Label>
                  </Row.Primary>
                </Row>
              )}
              <Row interactive>
                <Row.Primary onClick={onSearch}>
                  <Row.Leading>
                    <Icon name="search" size="md" />
                  </Row.Leading>
                  <Row.Label>Search in Files</Row.Label>
                  <Row.Meta>
                    <Kbd keys={searchKeys} variant="plain" />
                  </Row.Meta>
                </Row.Primary>
              </Row>
            </EmptyState.Section>
            <ChangedFiles changes={changes} onOpen={onOpen} />
          </div>
        )}
      </EmptyState>
    </div>
  );
}

function ChangedFiles({
  changes,
  onOpen,
}: {
  readonly changes: readonly WorktreeFile[];
  readonly onOpen: (path: string) => void;
}): ReactElement | null {
  const changed = changes.filter((change) => change.kind !== "deleted");

  if (changed.length === 0) return null;

  return (
    <EmptyState.Section title="Changes">
      {changed.map(({ path, kind }) => (
        <Row key={path} interactive>
          <Row.Primary onClick={() => onOpen(path)}>
            <FileLabel path={path} xstyle={statusColor[treeStatus(kind)]} />
          </Row.Primary>
        </Row>
      ))}
    </EmptyState.Section>
  );
}

function FileLabel({
  path,
  xstyle,
}: {
  readonly path: string;
  readonly xstyle?: (typeof statusColor)[keyof typeof statusColor];
}): ReactElement {
  const slash = path.lastIndexOf("/");

  return (
    <>
      <Row.Leading>
        <Icon name="file" size="md" />
      </Row.Leading>
      <Row.Label>
        <span {...props(xstyle)}>{path.slice(slash + 1)}</span>
        {slash > 0 && <span {...props(styles.directory)}>{path.slice(0, slash)}</span>}
      </Row.Label>
    </>
  );
}

const statusColor = create({
  added: { color: "var(--trees-status-added-override)" },
  untracked: { color: "var(--trees-status-untracked-override)" },
  modified: { color: "var(--trees-status-modified-override)" },
  renamed: { color: "var(--trees-status-renamed-override)" },
  deleted: { color: "var(--trees-status-deleted-override)" },
});

const styles = create({
  root: {
    position: "absolute",
    inset: 0,
    overflowY: "auto",
  },
  sections: { display: "flex", flexDirection: "column", gap: space.s6 },
  directory: { marginInlineStart: space.s2, color: role.contentTertiary },
  noMatch: {
    margin: 0,
    paddingInline: space.s2_5,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
  },
});
