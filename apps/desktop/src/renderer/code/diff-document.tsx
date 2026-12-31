import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceChanged } from "@nyte-ai/sdk/server";
import { EMPTY_TREE, namesRepository, patchContent } from "@nyte-ai/sdk/view";
import type { GitComparison } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { DEFAULT_CODE_VIEW_LAYOUT } from "@nyte-ai/ui/diffs";
import type { FileDiffMetadata } from "@nyte-ai/ui/diffs";
import { CodeView } from "@nyte-ai/ui/diffs/react";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { PIERRE_TOKEN_CSS } from "@nyte-ai/ui/worker-pool";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useCodeHighlighterOptions } from "../editing/syntax-themes.ts";
import { create, props } from "@stylexjs/stylex";
import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactElement, Ref } from "react";
import { DIFF_SEPARATOR_CSS, applyDiffScopes, diffMetrics } from "../shared/diff-view.tsx";
import { diffStyles } from "../shared/diff.stylex.ts";
import { fileDiff, patchDiffs } from "./git-pierre.ts";
import { HunkDiff } from "./hunk-diff.tsx";
import { useDisplayMode } from "./appearance.ts";
import { useRead } from "../workbench/git.ts";
import { toRepoPath } from "./git.ts";
import type { WorkspaceFeed } from "./workspace-feed.ts";
import { useDeviceSetting } from "./settings/device.ts";
import type { DeviceSettings } from "./settings/device.ts";
import type { DiffScope, DiffStyle } from "./split-layout.ts";

const SHADOW_CSS = `
${PIERRE_TOKEN_CSS}
:host {
  color-scheme: inherit;
  --diffs-bg: transparent;
}
${DIFF_SEPARATOR_CSS}
`;

type DiffLoad =
  | { readonly kind: "unchanged" }
  | { readonly kind: "notice"; readonly text: string }
  | {
      readonly kind: "ready";
      readonly id: string;
      readonly diffs: readonly FileDiffMetadata[];
      /** git's patch, when the diffs were read from it. */
      readonly patch?: string;
    };

function tooLarge(limit: number): DiffLoad {
  return {
    kind: "notice",
    text: `This diff is larger than ${String(Math.round(limit / 1_000_000))} MB, so it isn’t shown.`,
  };
}

function noticeWithoutLines(change: WorkspaceChanged): string {
  if (change.patch?.includes("\nold mode ") === true) return "Only the file’s permissions changed.";
  if (change.from !== undefined) return `The file was renamed from ${change.from}.`;

  return "The file is empty.";
}

export async function readDiff(
  connection: Pick<Connection, "call">,
  input: { readonly folder: string; readonly path: string } & GitComparison,
): Promise<DiffLoad> {
  const { folder, path, old } = input;

  if (namesRepository(path)) {
    return { kind: "notice", text: "This folder is a Git repository of its own." };
  }

  const { patches } = await connection.call("git.patches", {
    folder,
    old,
    new: input.new,
    paths: [path],
  });

  const change = patches.find((candidate) => candidate.path === path);

  if (change === undefined) return { kind: "unchanged" };
  const content = patchContent(change);

  switch (content.kind) {
    case "binary":
      return { kind: "notice", text: "This is a binary file, so there are no lines to show." };
    case "too_large":
      return tooLarge(content.limit);
    case "empty":
      return { kind: "notice", text: noticeWithoutLines(change) };
    case "text": {
      const diffs = patchDiffs(change, input.new);

      return diffs.some((diff) => diff.hunks.length > 0)
        ? { kind: "ready", id: change.id, diffs, patch: content.patch }
        : { kind: "notice", text: noticeWithoutLines(change) };
    }
    case "conflicted": {
      const sides = await connection.call("git.file", { folder, old, new: input.new, path });

      if (sides.old?.binary === true || sides.new?.binary === true) {
        return { kind: "notice", text: "This is a binary file, so there are no lines to show." };
      }

      return sides.old?.truncated === true || sides.new?.truncated === true
        ? tooLarge(SIDE_LIMIT)
        : { kind: "ready", id: change.id, diffs: [fileDiff(change, sides, input.new)] };
    }

    default: {
      const exhaustive: never = content;

      return exhaustive;
    }
  }
}

const SIDE_LIMIT = 4 << 20;

const PLAIN_TEXT_OVER_LINES = 5000;

const NO_HEADER = "0px";

const LAYOUT = { ...DEFAULT_CODE_VIEW_LAYOUT, paddingTop: 0 };

const versions = new WeakMap<readonly FileDiffMetadata[], number>();

let nextVersion = 0;

function versionFor(diffs: readonly FileDiffMetadata[]): number {
  const known = versions.get(diffs);

  if (known !== undefined) return known;
  nextVersion += 1;
  versions.set(diffs, nextVersion);

  return nextVersion;
}

export interface DiffDocumentHandle {
  focus(): void;
}

export function DiffDocumentView({
  ref,
  connection,
  feed,
  folder,
  path,
  scope,
  diffStyle,
  settings,
  active = false,
  onOpenFile,
}: {
  readonly ref?: Ref<DiffDocumentHandle>;
  readonly connection: Connection;
  readonly feed: Pick<WorkspaceFeed, "subscribe" | "get">;
  readonly folder: string;
  readonly path: string;
  readonly scope?: DiffScope | undefined;
  readonly diffStyle: DiffStyle;
  readonly settings: DeviceSettings;
  readonly active?: boolean;
  readonly onOpenFile: (path: string) => void;
}): ReactElement | null {
  const [attempt, setAttempt] = useState(0);
  const { changes, git, repository } = useSyncExternalStore(feed.subscribe, feed.get);
  const container = useRef<HTMLDivElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(active);
  const mode = useDisplayMode(settings);
  const lineNumbers = useDeviceSetting(settings.fileLineNumbers);
  const wordWrap = useDeviceSetting(settings.fileWordWrap);
  const codeFontSize = useDeviceSetting(settings.codeFontSize);
  const highlighter = useCodeHighlighterOptions();
  const head = repository?.head === undefined ? EMPTY_TREE : "HEAD";
  const old = scope === "unstaged" ? "index" : head;
  const against = scope === "staged" ? "index" : "worktree";
  const changed = changes.find((file) => file.path === path);

  const version =
    changed === undefined ? (git.unlisted > 0 ? git.cursor : "unchanged") : changed.id;

  const read = useRead(
    git.read ? [folder, path, old, against, version, String(attempt)].join("\u0000") : undefined,
    async () =>
      readDiff(connection, {
        folder,
        path: toRepoPath(path, folder, repository),
        old,
        new: against,
      }),
  );

  const load = read.data;

  useImperativeHandle(ref, () => ({
    focus() {
      pendingFocus.current = container.current === null;
      container.current?.focus({ preventScroll: true });
    },
  }));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- focuses the diff's scroller once it mounts while this tab is active
  useLayoutEffect(() => {
    if (container.current === null || !active || !pendingFocus.current) return;
    pendingFocus.current = false;
    container.current.focus({ preventScroll: true });
  }, [active, load?.kind]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- gives the diffs their change colours on the root they inherit from
  useLayoutEffect(() => {
    if (root.current !== null) applyDiffScopes(root.current);
  }, [mode, load?.kind]);

  const failure = read.error?.message ?? (git.read ? undefined : (git.failure ?? undefined));

  if (failure !== undefined) {
    return (
      <div role="alert" {...props(text.smRelaxed, styles.state)}>
        <p {...props(styles.message)}>{failure}</p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((count) => count + 1)}>
          Try Again
        </Button>
      </div>
    );
  }

  if (load === undefined) return <div {...props(text.smRelaxed, styles.state)}>Loading diff…</div>;

  if (load.kind !== "ready") {
    return (
      <div {...props(text.smRelaxed, styles.state)}>
        <p {...props(styles.message)}>
          {load.kind === "unchanged"
            ? `No ${scope ?? "uncommitted"} changes in ${path}.`
            : load.text}
        </p>
        {changed?.status !== "deleted" && !namesRepository(path) && (
          <Button size="sm" variant="outline" onClick={() => onOpenFile(path)}>
            Open File
          </Button>
        )}
      </div>
    );
  }

  const className = props(diffStyles.patch, styles.scroller).className;
  const containerRef = (node: HTMLDivElement | null): void => {
    container.current = node;
    if (node !== null) node.tabIndex = -1;
  };
  const options = {
    ...highlighter,
    themeType: mode,
    diffStyle,
    diffIndicators: "bars",
    lineDiffType: "word",
    disableFileHeader: true,
    disableLineNumbers: !lineNumbers,
    overflow: wordWrap ? "wrap" : "scroll",
    tokenizeMaxLength: PLAIN_TEXT_OVER_LINES,
    itemMetrics: diffMetrics(codeFontSize, NO_HEADER),
    layout: LAYOUT,
    unsafeCSS: SHADOW_CSS,
  } as const;

  return (
    <div ref={root} {...props(styles.root)}>
      {scope !== undefined &&
      load.patch !== undefined &&
      connection.supports("git.stage", "hunk") ? (
        <HunkDiff
          connection={connection}
          folder={folder}
          path={path}
          repoPath={toRepoPath(path, folder, repository)}
          scope={scope}
          id={load.id}
          patch={load.patch}
          file={changed}
          codeFontSize={codeFontSize}
          options={options}
          className={className}
          containerRef={containerRef}
          onConflict={() => setAttempt((count) => count + 1)}
        />
      ) : (
        <CodeView
          disableWorkerPool
          items={load.diffs.map((diff, index) => ({
            id: `${String(index)}:${diff.name}`,
            type: "diff",
            fileDiff: diff,
            version: versionFor(load.diffs),
          }))}
          className={className}
          containerRef={containerRef}
          options={options}
        />
      )}
    </div>
  );
}

const styles = create({
  root: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  scroller: {
    flex: 1,
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    overflow: "auto",
    outline: "none",
    "--diffs-bg-buffer-override": "transparent",
    "--diffs-bg-context-override": "transparent",
    "--diffs-bg-context-gutter-override": "transparent",
  },
  state: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s2,
    flex: 1,
    padding: space.s6,
    color: role.contentSecondary,
    textAlign: "center",
  },
  message: {
    margin: 0,
    maxWidth: 420,
    overflowWrap: "break-word",
    textWrap: "pretty",
  },
});
