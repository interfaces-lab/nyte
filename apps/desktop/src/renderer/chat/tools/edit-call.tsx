import { create, props } from "@stylexjs/stylex";
import { pathLeaf, fileUrl, tidyPath, toolFacts, toolNoun, toolVerbs } from "@nyte-ai/sdk/view";
import type { ToolClass, ToolPart } from "@nyte-ai/sdk/view";
import { editDiff, readEditDiff } from "./edit-diff.ts";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { glyph, media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { appearance, motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { FileDiffMetadata } from "@nyte-ai/ui/diffs";
import { deferredComponent } from "../../lib/deferred-component.ts";
import { ChangeStats } from "../../shared/change-stats.tsx";
import { filesChangedStyles } from "../files-changed-card.stylex.ts";
import { useFileOpener } from "../../shared/open-file-context.ts";
import { useTranscriptScope } from "../transcript-context.ts";
import { activityStyles } from "../shimmer.stylex.ts";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome } from "./tool-line.tsx";
import { errorMessage } from "../../../shared/error-message.ts";

const DiffView = deferredComponent(
  async () => (await import("../../shared/diff-view.tsx")).DiffView,
);

type EditToolClass = Extract<ToolClass, { readonly kind: "edit" }>;

type ReadDiff =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly file: FileDiffMetadata | undefined }
  | { readonly kind: "failed"; readonly message: string };

const TRANSITION = {
  transitionDuration: {
    default: motion.durationFast,
    "@media (prefers-reduced-motion: reduce)": "0s",
  },
  transitionTimingFunction: motion.easeOut,
} as const;

const styles = create({
  line: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    whiteSpace: "nowrap",
    userSelect: "none",
    "--_action": role.contentSecondary,
    "--_file": {
      default: role.contentTertiary,
      ":hover": { [media.hover]: role.contentSecondary },
    },
    "--_chevron": "0",
    "--_chevron-color": role.contentQuaternary,
  },
  lineToggle: {
    cursor: appearance.cursorInteractive,
    "--_action": {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
    },
    "--_chevron": {
      default: "0",
      ":hover": { [media.hover]: "1" },
      ":focus-within": "1",
      "[data-panel-open]": "1",
    },
    "--_chevron-color": {
      default: role.contentQuaternary,
      ":hover": { [media.hover]: role.contentTertiary },
      "[data-panel-open]": role.contentTertiary,
    },
  },
  lineDimmed: { "--_action": role.contentTertiary, "--_file": role.contentTertiary },
  action: { flexShrink: 0, color: "var(--_action)", transitionProperty: "color", ...TRANSITION },
  file: {
    flexShrink: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: { default: "var(--_file)", ":focus-visible": role.contentSecondary },
    transitionProperty: "color",
    ...TRANSITION,
  },
  fileButton: {
    cursor: appearance.cursorInteractive,
    textDecorationLine: {
      default: "none",
      ":hover": { [media.hover]: "underline" },
    },
  },
  statsLine: { display: "inline-flex", flexShrink: 0, marginInlineStart: space.s2 },
  chevron: {
    width: glyph.md,
    height: glyph.md,
    color: "var(--_chevron-color)",
    opacity: "var(--_chevron)",
    transitionProperty: "color, opacity, transform",
    ...TRANSITION,
  },
});

export function EditCallView({
  call,
  toolClass,
  cwd,
}: {
  readonly call: ToolPart;
  readonly toolClass: EditToolClass;
  readonly cwd: string | undefined;
}): ReactElement {
  const tool = toolFacts(call, { verbs: toolVerbs(toolClass) });
  const { status, running } = tool;
  const opener = useFileOpener();
  const readBlob = useTranscriptScope()?.readBlob;
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<ReadDiff>();
  const facts = editDiff(call);
  const path = tidyPath(toolClass.path, cwd);
  const name = pathLeaf(path);
  const verb =
    status.tone !== "success"
      ? tool.verb
      : facts?.created === true
        ? "Created"
        : facts?.deleted === true
          ? "Deleted"
          : tool.verb;

  const file = running || facts?.deleted === true ? undefined : fileUrl(toolClass.path, cwd);
  const openFile =
    file === undefined || opener === undefined ? undefined : () => opener(toolClass.path);

  const diff =
    facts === undefined || (facts.added === 0 && facts.removed === 0) ? undefined : facts;
  const stats = diff && <ChangeStats added={diff.added} removed={diff.removed} />;
  const expands = diff?.kept === true && readBlob !== undefined;

  const toggle = (next: boolean): void => {
    setOpen(next);
    if (!next || diff === undefined || readBlob === undefined) return;
    if (read !== undefined && read.kind !== "failed") return;
    setRead({ kind: "loading" });
    readEditDiff(diff, readBlob).then(
      (file) => setRead({ kind: "ready", file }),
      (cause: unknown) =>
        setRead({
          kind: "failed",
          message: errorMessage(cause),
        }),
    );
  };

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={toggle}
      disabled={!expands}
      xstyle={toolCardStyles.stack}
    >
      <Collapsible.Trigger
        variant="plain"
        nativeButton={false}
        render={<div />}
        xstyle={[
          styles.line,
          expands && styles.lineToggle,
          status.tone === "stopped" && styles.lineDimmed,
          focus.ringInset,
        ]}
      >
        {verb !== undefined && (
          <span {...props(styles.action, running && activityStyles.shimmer)}>{verb}</span>
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              openFile === undefined ? (
                <span {...props(styles.file)}>{name}</span>
              ) : (
                <a
                  href={file}
                  onClick={(event) => {
                    event.preventDefault();
                    openFile();
                  }}
                  {...props(styles.file, styles.fileButton, focus.ring)}
                >
                  {name}
                </a>
              )
            }
          />
          <TooltipContent>{path}</TooltipContent>
        </Tooltip>
        {verb === undefined && <span {...props(styles.action)}>{toolNoun(toolClass)}</span>}
        {stats && <span {...props(styles.statsLine)}>{stats}</span>}
        <ToolOutcome status={status} />
        {expands && <Collapsible.Chevron size="2xs" xstyle={styles.chevron} />}
      </Collapsible.Trigger>
      {expands && (
        <Collapsible.Panel data-tool-body>
          {read?.kind === "ready" && read.file !== undefined && (
            <DiffView diff={{ file: read.file }} variant="inline" />
          )}
          {read?.kind === "ready" && read.file === undefined && (
            <p {...props(filesChangedStyles.patchNote)}>The diff is binary or too large to show.</p>
          )}
          {read?.kind === "loading" && (
            <p {...props(filesChangedStyles.patchNote)}>Loading the diff…</p>
          )}
          {read?.kind === "failed" && (
            <p {...props(filesChangedStyles.patchNote)}>Couldn't load the diff: {read.message}</p>
          )}
        </Collapsible.Panel>
      )}
    </Collapsible.Root>
  );
}
