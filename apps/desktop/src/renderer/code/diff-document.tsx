import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import type { FileDiffMetadata, PostRenderPhase } from "@nyte-ai/ui/diffs";
import { FileDiff } from "@nyte-ai/ui/diffs/react";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { PIERRE_TOKEN_CSS } from "@nyte-ai/ui/worker-pool";
import { useCodeHighlighterOptions } from "../editing/syntax-themes.ts";
import { create, props } from "@stylexjs/stylex";
import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, Ref } from "react";
import { DIFF_SEPARATOR_CSS, applyDiffScopes } from "../shared/diff-view.tsx";
import { diffStyles } from "../shared/diff.stylex.ts";
import { fileDiff, patchDiffs } from "./git-pierre.ts";
import { useDisplayMode } from "./appearance.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { useDeviceSetting } from "./settings/device.ts";
import type { DeviceSettings } from "./settings/device.ts";
import type { DiffStyle } from "./split-layout.ts";

const SHADOW_CSS = `
${PIERRE_TOKEN_CSS}
:host {
  color-scheme: inherit;
  --diffs-bg: transparent;
}
${DIFF_SEPARATOR_CSS}
`;

type DiffLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "empty" }
  | { readonly kind: "binary" }
  | { readonly kind: "ready"; readonly diffs: readonly FileDiffMetadata[] }
  | { readonly kind: "error"; readonly message: string };

function onDiffPostRender(...[node, , phase]: [HTMLElement, unknown, PostRenderPhase]): void {
  if (phase !== "unmount") applyDiffScopes(node);
}

/** What a parent can do with a {@linkcode DiffDocumentView} through its `ref`. */
export interface DiffDocumentHandle {
  /** Focuses the diff so the keyboard scrolls it, or as soon as it loads when it is still loading. */
  focus(): void;
}

/**
 * A diff tab: the file's uncommitted changes against `HEAD`. It focuses itself once it loads when `active` is
 * true, and offers Try Again when the diff fails to load.
 */
export function DiffDocumentView({
  ref,
  connection,
  folder,
  path,
  diffStyle,
  settings,
  active = false,
  onOpenFile,
}: {
  readonly ref?: Ref<DiffDocumentHandle>;
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly diffStyle: DiffStyle;
  readonly settings: DeviceSettings;
  readonly active?: boolean;
  readonly onOpenFile: (path: string) => void;
}): ReactElement {
  const [attempt, setAttempt] = useState(0);

  return (
    <DiffSession
      key={`${path}:${String(attempt)}`}
      ref={ref}
      connection={connection}
      folder={folder}
      path={path}
      diffStyle={diffStyle}
      settings={settings}
      active={active}
      onOpenFile={onOpenFile}
      onRetry={() => setAttempt((count) => count + 1)}
    />
  );
}

function DiffSession({
  ref,
  connection,
  folder,
  path,
  diffStyle,
  settings,
  active,
  onOpenFile,
  onRetry,
}: {
  readonly ref?: Ref<DiffDocumentHandle>;
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly diffStyle: DiffStyle;
  readonly settings: DeviceSettings;
  readonly active: boolean;
  readonly onOpenFile: (path: string) => void;
  readonly onRetry: () => void;
}): ReactElement {
  const [load, setLoad] = useState<DiffLoad>({ kind: "loading" });
  const scroller = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(active);
  const mode = useDisplayMode(settings);
  const lineNumbers = useDeviceSetting(settings.fileLineNumbers);
  const wordWrap = useDeviceSetting(settings.fileWordWrap);
  const highlighter = useCodeHighlighterOptions();

  useImperativeHandle(ref, () => ({
    focus() {
      if (scroller.current !== null) {
        pendingFocus.current = false;
        scroller.current.focus({ preventScroll: true });
      } else {
        pendingFocus.current = true;
      }
    },
  }));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- focuses the diff scroller once it mounts while this tab is active
  useLayoutEffect(() => {
    if (load.kind !== "ready" || !active || !pendingFocus.current) return;
    pendingFocus.current = false;
    scroller.current?.focus({ preventScroll: true });
  }, [active, load.kind]);

  useMountEffect(() => {
    const stop = new AbortController();

    void (async () => {
      const answered = await connection.call(
        "git.patches",
        { folder, old: "HEAD", new: "worktree", paths: [path] },
        { signal: stop.signal },
      );

      if (stop.signal.aborted) return;
      const change = answered.patches[0];

      if (change === undefined) {
        setLoad({ kind: "empty" });

        return;
      }

      if (change.binary === true) {
        setLoad({ kind: "binary" });

        return;
      }

      const parsed = patchDiffs(change, "worktree");

      if (parsed.length > 0) {
        setLoad({ kind: "ready", diffs: parsed });

        return;
      }

      const sides = await connection.call(
        "git.file",
        { folder, old: "HEAD", new: "worktree", path },
        { signal: stop.signal },
      );

      if (stop.signal.aborted) return;
      if (sides.old?.binary === true || sides.new?.binary === true) {
        setLoad({ kind: "binary" });

        return;
      }

      setLoad({ kind: "ready", diffs: [fileDiff(change, sides, "worktree")] });
    })().catch((cause: unknown) => {
      if (!stop.signal.aborted) setLoad({ kind: "error", message: errorMessage(cause) });
    });

    return () => stop.abort();
  });

  if (load.kind === "loading") {
    return <div {...props(styles.state)}>Loading diff…</div>;
  }

  if (load.kind === "empty") {
    return (
      <div {...props(styles.state)}>
        <p {...props(styles.message)}>No uncommitted changes in {path}.</p>
        <Button size="sm" variant="outline" onClick={() => onOpenFile(path)}>
          Open File
        </Button>
      </div>
    );
  }

  if (load.kind === "binary") {
    return (
      <div {...props(styles.state)}>
        <p {...props(styles.message)}>Binary file diff cannot be displayed for {path}.</p>
      </div>
    );
  }

  if (load.kind === "error") {
    return (
      <div role="alert" {...props(styles.state)}>
        <p {...props(styles.message)}>{load.message}</p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try Again
        </Button>
      </div>
    );
  }

  const diffOptions = {
    ...highlighter,
    themeType: mode,
    diffStyle,
    diffIndicators: "bars" as const,
    lineDiffType: "word" as const,
    disableFileHeader: true,
    disableLineNumbers: !lineNumbers,
    overflow: wordWrap ? ("wrap" as const) : ("scroll" as const),
    unsafeCSS: SHADOW_CSS,
    onPostRender: onDiffPostRender,
  };

  return (
    <div ref={scroller} tabIndex={-1} {...props(styles.scroller)}>
      {load.diffs.map((diff, index) => (
        <FileDiff
          key={`${String(index)}:${diff.name}`}
          disableWorkerPool
          fileDiff={diff}
          className={props(diffStyles.patch, styles.diff).className}
          options={diffOptions}
        />
      ))}
    </div>
  );
}

const styles = create({
  scroller: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: "auto",
    outline: "none",
  },
  diff: {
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
    fontSize: type.fontSm,
    lineHeight: type.leadingBase,
    textAlign: "center",
  },
  message: {
    margin: 0,
    maxWidth: 420,
    overflowWrap: "break-word",
    textWrap: "pretty",
  },
});
