import { useFileTree } from "@nyte-ai/ui/trees/react";
import { useState } from "react";
import { PIERRE_TREE_CSS } from "@nyte-ai/ui/worker-pool";
import { treeItemHeight } from "../workbench/tree-theme.ts";

/** Creates the explorer's Pierre tree. */
export function useExplorerTree() {
  const [itemHeight] = useState(treeItemHeight);

  const { model } = useFileTree({
    paths: [],
    density: "compact",
    itemHeight,
    unsafeCSS: PIERRE_TREE_CSS,
    flattenEmptyDirectories: true,
    initialExpansion: 1,
    search: false,
  });

  return { model };
}
