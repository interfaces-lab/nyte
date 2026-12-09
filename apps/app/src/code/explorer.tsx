import type { Connection } from "@nyte-ai/sdk/connect";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { FileTree, useFileTree } from "@nyte-ai/ui/trees/react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { PIERRE_TREE_CSS } from "@nyte-ai/ui/worker-pool";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { createTreeFeed } from "../editor/tree-feed.ts";
import { fileRow } from "../workbench/tree-paths.ts";
import { workbenchStyles } from "../workbench/workbench.stylex.ts";
import type { TreeFeed } from "../editor/tree-feed.ts";

const ROW_HEIGHT = 24;

function follow(
  connection: Connection,
  folder: string,
  feed: TreeFeed,
  report: (failure: string | null) => void,
): () => void {
  const stop = new AbortController();
  const failed = (cause: unknown): void => {
    if (!stop.signal.aborted) report(cause instanceof Error ? cause.message : String(cause));
  };

  void (async () => {
    for await (const event of connection.watch(
      "files.watch",
      { folder },
      { signal: stop.signal },
    )) {
      report(null);
      feed.files(event);
    }
  })().catch(failed);

  void (async () => {
    for await (const event of connection.watch("git.watch", { folder }, { signal: stop.signal })) {
      feed.status(event);
    }
  })().catch(failed);

  return () => stop.abort();
}

/** The folder's files and their git status, as `files.watch` and `git.watch` send them. */
export function Explorer({
  connection,
  folder,
  onOpen,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly onOpen: (path: string) => void;
}): ReactElement {
  const [failure, setFailure] = useState<string | null>(null);

  const { model } = useFileTree({
    paths: [],
    density: "compact",
    itemHeight: ROW_HEIGHT,
    unsafeCSS: PIERRE_TREE_CSS,
    flattenEmptyDirectories: true,
    initialExpansion: 1,
    search: false,
  });

  useMountEffect(() => follow(connection, folder, createTreeFeed(model, folder), setFailure));

  return (
    <>
      {failure !== null && (
        <div role="alert" {...props(styles.failure)}>
          {failure}
        </div>
      )}
      <FileTree
        model={model}
        onClick={(event) => {
          const path = fileRow(event.nativeEvent)?.dataset["itemPath"];

          if (path !== undefined) onOpen(path);
        }}
        {...props(workbenchStyles.treeTheme, styles.tree)}
      />
    </>
  );
}

const styles = create({
  tree: {
    "--trees-bg-override": "transparent",
    display: "block",
    flex: 1,
    width: "100%",
    minHeight: 0,
    paddingBlockStart: space.s1,
  },
  failure: {
    paddingBlock: space.s2,
    paddingInline: space.s3,
    color: role.contentSecondary,
    fontSize: type.fontSm,
  },
});
