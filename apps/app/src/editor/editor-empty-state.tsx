import { create, props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import type { MentionFile } from "../data/files.ts";
import type { WorktreeFile } from "./worktree-files.ts";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { createFileRanking } from "../data/file-ranking.ts";
import { treeStatus } from "./tree-theme.ts";
import { nyte } from "../contract/nyte.ts";

const MATCH_LIMIT = 50;

function useOpenableFiles(files: readonly MentionFile[] | undefined) {
  "use memo";

  const openable = (files ?? []).filter((file) => file.kind === "file");

  return {
    rank: createFileRanking(openable, MATCH_LIMIT),
    byPath: new Map(openable.map((file) => [file.displayPath, file])),
  };
}

export function EditorEmptyState({
  files,
  changes,
  explorerVisible,
  onOpen,
  onShowExplorer,
  onSearch,
  searchKeys,
  onNewFile,
}: {
  readonly files: readonly MentionFile[] | undefined;
  readonly changes: readonly WorktreeFile[];
  readonly explorerVisible: boolean;
  readonly onOpen: (file: MentionFile) => void;
  readonly onShowExplorer: () => void;
  readonly onSearch: () => void;
  readonly searchKeys: readonly string[];
  /** Names a new file in the explorer. Offered with ⌘N where the Editor is the window's main area. */
  readonly onNewFile?: () => void;
}): ReactElement {
  const id = useId();
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const needle = query.trim().toLocaleLowerCase();
  const mod = nyte.platform === "darwin" ? "⌘" : "Ctrl";

  const { rank, byPath } = useOpenableFiles(files);

  const matches = needle === "" ? [] : rank(needle);
  const active = Math.min(highlight, matches.length - 1);

  return (
    <div {...props(styles.root)}>
      <div {...props(styles.content)}>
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

              if (event.key === "Enter") onOpen(matches[active]);
            }}
          />
        </InputGroup>

        {needle !== "" ? (
          matches.length === 0 ? (
            <p role="status" {...props(styles.noMatch)}>
              No files match “{query.trim()}”
            </p>
          ) : (
            <div id={`${id}-matches`} role="listbox" aria-label="Files">
              {matches.map((file, index) => (
                <Row key={file.path} interactive selected={index === active}>
                  <Row.Primary
                    id={`${id}-match-${index}`}
                    role="option"
                    aria-selected={index === active}
                    tabIndex={-1}
                    onClick={() => onOpen(file)}
                    onPointerMove={() => setHighlight(index)}
                  >
                    <FileLabel path={file.displayPath} />
                  </Row.Primary>
                </Row>
              ))}
            </div>
          )
        ) : (
          <div {...props(styles.sections)}>
            <section aria-labelledby={`${id}-start`} {...props(styles.section)}>
              <h2 id={`${id}-start`} {...props(styles.heading)}>
                Start
              </h2>
              {onNewFile !== undefined && (
                <Row interactive>
                  <Row.Primary onClick={onNewFile}>
                    <Row.Leading>
                      <Icon name="file-add" size="md" />
                    </Row.Leading>
                    <Row.Label>New File</Row.Label>
                    <Row.Meta>
                      <Kbd keys={[mod, "N"]} variant="plain" />
                    </Row.Meta>
                  </Row.Primary>
                </Row>
              )}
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
            </section>
            <ChangedFiles id={`${id}-changes`} changes={changes} byPath={byPath} onOpen={onOpen} />
          </div>
        )}
      </div>
    </div>
  );
}

function ChangedFiles({
  id,
  changes,
  byPath,
  onOpen,
}: {
  readonly id: string;
  readonly changes: readonly WorktreeFile[];
  readonly byPath: ReadonlyMap<string, MentionFile>;
  readonly onOpen: (file: MentionFile) => void;
}): ReactElement | null {
  const changed = changes.flatMap((change) => {
    const file = byPath.get(change.path);

    return file === undefined ? [] : [{ file, status: treeStatus(change.kind) }];
  });

  if (changed.length === 0) return null;

  return (
    <section aria-labelledby={id} {...props(styles.section)}>
      <h2 id={id} {...props(styles.heading)}>
        Changes
      </h2>
      {changed.map(({ file, status }) => (
        <Row key={file.path} interactive>
          <Row.Primary onClick={() => onOpen(file)}>
            <FileLabel path={file.displayPath} xstyle={statusColor[status]} />
          </Row.Primary>
        </Row>
      ))}
    </section>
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
  content: {
    display: "flex",
    flexDirection: "column",
    gap: space.s5,
    maxWidth: 880,
    marginInline: "auto",
    paddingInline: space.s6,
    paddingBlock: "min(14vh, 96px) 24px",
  },
  sections: { display: "flex", flexDirection: "column", gap: space.s6 },
  section: { display: "flex", flexDirection: "column", gap: space.s0_5, minWidth: 0 },
  heading: {
    margin: 0,
    paddingInline: space.s2_5,
    paddingBlockEnd: space.s1,
    color: role.contentTertiary,
    fontSize: type.fontXs,
    lineHeight: type.leadingXs,
    fontWeight: type.weightMedium,
  },
  directory: { marginInlineStart: space.s2, color: role.contentTertiary },
  noMatch: {
    margin: 0,
    paddingInline: space.s2_5,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
  },
});
