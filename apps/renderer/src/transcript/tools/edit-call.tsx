import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { ChatsEdit, ChatsEntry } from "@nyte-ai/sdk/server";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { parseDiffFromFile } from "@nyte-ai/ui/diffs";
import type { FileDiffMetadata, FileDiffOptions } from "@nyte-ai/ui/diffs";
import { FileDiff } from "@nyte-ai/ui/diffs/react";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { control, glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import {
  PIERRE_HIGHLIGHTER_OPTIONS,
  PIERRE_TOKEN_CSS,
  PierreWorkerProvider,
} from "@nyte-ai/ui/worker-pool";
import { ChangeStats } from "../../components/change-stats.tsx";
import { fileFromUrl } from "../../references/message-references.ts";
import { diffView } from "../../theme/schema.stylex.ts";
import { activityStyles } from "../activity.stylex.ts";
import { basename, fileUrl, tidyPath, toolNoun, toolVerbs } from "../presentation.ts";
import type { ToolCallDensity, ToolClass } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { useTranscriptScope } from "../transcript-context.tsx";
import { toolCardStyles } from "./tool-card.tsx";
import { ToolOutcome } from "./tool-line.tsx";

type EditToolClass = Extract<ToolClass, { readonly kind: "edit" }>;

const CARD_PREVIEW_ROWS = 4;

const TRANSITION = {
  transitionDuration: {
    default: motion.durationFast,
    "@media (prefers-reduced-motion: reduce)": "0s",
  },
  transitionTimingFunction: motion.easeOut,
} as const;

const SHADOW_CSS = `
${PIERRE_TOKEN_CSS}
:host {
  color-scheme: inherit;
}
[data-line-type="context"],
[data-gutter-buffer] {
  --diffs-line-bg: var(--diffs-bg);
}
[data-line-type="change-addition"] {
  --diffs-line-bg: var(--diffs-bg-addition);
}
[data-line-type="change-deletion"] {
  --diffs-line-bg: var(--diffs-bg-deletion);
}
`;

const PATCH_OPTIONS = {
  ...PIERRE_HIGHLIGHTER_OPTIONS,
  diffIndicators: "classic",
  disableFileHeader: true,
  lineDiffType: "word",
  unsafeCSS: SHADOW_CSS,
  diffStyle: "unified",
  overflow: "scroll",
} satisfies FileDiffOptions<undefined, undefined>;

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
  card: {
    "--_expand-opacity": {
      default: 0,
      ":hover": { [media.hover]: 1 },
      ":focus-within": 1,
    },
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    width: "100%",
    minWidth: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s2,
    color: role.contentPrimary,
    fontFamily: type.fontSans,
    textDecorationLine: "none",
    whiteSpace: "nowrap",
    userSelect: "none",
  },
  headerLink: { cursor: appearance.cursorInteractive },
  headerIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: 12,
    height: 12,
  },
  headerFile: {
    flexShrink: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: role.contentSecondary,
  },
  cardBodyCollapsed: {
    maxHeight: `calc(${CARD_PREVIEW_ROWS} * ${diffView.lineHeight})`,
    overflow: "clip",
  },
  expand: {
    position: "absolute",
    insetInline: 0,
    bottom: 0,
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "center",
    height: control.heightXs,
    paddingBottom: space.px,
    backgroundImage: `linear-gradient(to bottom, transparent 0%, ${role.bgBase} 100%)`,
    color: {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
    },
    opacity: { default: "var(--_expand-opacity)", ":focus-visible": 1 },
    transitionProperty: "color, opacity",
    ...TRANSITION,
  },
  expandOpen: { position: "relative", backgroundImage: "none", opacity: 1 },
  expandIconOpen: { transform: "rotate(180deg)" },
  diffSurface: {
    boxSizing: "border-box",
    minWidth: 0,
    overflow: "clip",
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
  },
  diffInline: {
    marginTop: space.s1,
    marginBottom: space.s0_5,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
  },
  diffCard: { borderRadius: 0 },
  diffBody: { minWidth: 0, overflow: "auto", maxHeight: diffView.previewMaxHeight },
  diffPatch: {
    display: "block",
    width: "100%",
    minWidth: 0,
    maxWidth: "100%",
    "--diffs-light-bg": "transparent",
    "--diffs-dark-bg": "transparent",
    "--diffs-light": role.contentPrimary,
    "--diffs-dark": role.contentPrimary,
    "--diffs-bg-buffer-override": role.bgBase,
    "--diffs-bg-context-override": role.bgBase,
    "--diffs-bg-context-gutter-override": role.bgBase,
    "--diffs-bg-separator-override": role.bgMutedTranslucent,
    "--diffs-fg-number-override": role.contentTertiary,
    "--diffs-bg-selection-override": role.fillSecondary,
    "--diffs-gap-style": "none",
    "--diffs-gap-block": "0px",
    "--diffs-min-number-column-width": "calc(4ch + 8px)",
    "--diffs-font-family": type.fontMono,
    "--diffs-header-font-family": type.fontSans,
    "--diffs-font-size": type.fontCode,
    "--diffs-line-height": diffView.lineHeight,
    "--diffs-tab-size": 4,
  },
  rawDiff: {
    margin: 0,
    padding: `${space.s2} ${space.s3}`,
    overflowX: "auto",
    whiteSpace: "pre",
    color: role.contentSecondary,
  },
});

function editMetadata(edit: ChatsEdit): FileDiffMetadata {
  return parseDiffFromFile(
    { name: edit.path, contents: edit.old ?? "" },
    { name: edit.path, contents: edit.new ?? "" },
  );
}

function fallbackUnifiedDiff(edit: ChatsEdit): string {
  const removed = (edit.old ?? "")
    .split("\n")
    .filter((line, index, list) => !(index === list.length - 1 && line === ""))
    .map((line) => `-${line}`);
  const added = (edit.new ?? "")
    .split("\n")
    .filter((line, index, list) => !(index === list.length - 1 && line === ""))
    .map((line) => `+${line}`);

  return [...removed, ...added].join("\n");
}

function EditDiffBody({
  edit,
  variant,
}: {
  readonly edit: ChatsEdit | undefined;
  readonly variant: "inline" | "card";
}): ReactElement {
  if (edit === undefined || (edit.old === undefined && edit.new === undefined)) {
    return (
      <div
        {...props(styles.diffSurface, variant === "card" ? styles.diffCard : styles.diffInline)}
      >
        <pre {...props(text.code, styles.rawDiff)}>Diff details not loaded.</pre>
      </div>
    );
  }

  const canUseWorkers = typeof Worker !== "undefined" && typeof document !== "undefined";

  return (
    <div {...props(styles.diffSurface, variant === "card" ? styles.diffCard : styles.diffInline)}>
      <div data-nyte-scrollport="balanced" {...props(styles.diffBody)}>
        {canUseWorkers ? (
          <PierreWorkerProvider>
            <FileDiff
              fileDiff={editMetadata(edit)}
              options={PATCH_OPTIONS}
              className={props(styles.diffPatch).className}
            />
          </PierreWorkerProvider>
        ) : (
          <pre {...props(text.code, styles.rawDiff)}>{fallbackUnifiedDiff(edit)}</pre>
        )}
      </div>
    </div>
  );
}

export function EditCallView({
  tool,
  toolClass,
  cwd,
  density,
}: {
  readonly tool: StepToolData;
  readonly toolClass: EditToolClass;
  readonly cwd: string | undefined;
  readonly density: ToolCallDensity;
}): ReactElement {
  const scope = useTranscriptScope();
  const [open, setOpen] = useState(false);
  const [loadedResult, setLoadedResult] = useState<ChatsEntry | undefined>(undefined);

  const { status } = tool;
  const running = status.tense === "running";
  const verbs = toolVerbs(toolClass);
  const baseVerb = status.tense === "none" ? undefined : verbs[status.tense];

  const resultEntry = loadedResult ?? tool.resultEntry;
  const summaryEdit = tool.step.edits?.[0];
  const fullEdit =
    resultEntry?.message.edits?.find((candidate) => candidate.path === toolClass.path) ??
    resultEntry?.message.edits?.[0];

  const added = fullEdit?.added ?? summaryEdit?.added ?? 0;
  const removed = fullEdit?.removed ?? summaryEdit?.removed ?? 0;
  const created = (fullEdit?.status ?? summaryEdit?.status) === "added";
  const path = tidyPath(toolClass.path, cwd);
  const name = basename(path);
  const verb = status.tone === "success" && created ? "Created" : baseVerb;

  const file = running ? undefined : fileFromUrl(fileUrl(toolClass.path, cwd) ?? "");
  const canOpenFile = file !== undefined && scope?.onOpenFile !== undefined;

  const hasInlineDiff =
    fullEdit !== undefined && (fullEdit.old !== undefined || fullEdit.new !== undefined);
  const hasDiff = added > 0 || removed > 0 || fullEdit !== undefined;
  const stats = hasInlineDiff && <ChangeStats added={added} removed={removed} />;

  const handleOpenChange = (next: boolean): void => {
    setOpen(next);

    if (
      next &&
      fullEdit === undefined &&
      tool.step.result !== undefined &&
      scope !== undefined
    ) {
      void scope.readEntry(tool.step.result).then((entry) => {
        if (entry !== undefined) setLoadedResult(entry);
      });
    }
  };

  if (density === "detailed" && hasInlineDiff) {
    const lineEstimate = Math.max(
      added + removed,
      (fullEdit?.new ?? "").split("\n").length,
      (fullEdit?.old ?? "").split("\n").length,
    );
    const expandable = lineEstimate > CARD_PREVIEW_ROWS;

    const header = (
      <>
        <span aria-hidden="true" {...props(styles.headerIcon)}>
          <FileTypeIcon path={path} />
        </span>
        <span {...props(styles.headerFile)}>{name}</span>
        {stats}
        <ToolOutcome status={status} />
      </>
    );

    return (
      <Collapsible.Root
        open={open}
        onOpenChange={handleOpenChange}
        xstyle={[toolCardStyles.card, toolCardStyles.framed, styles.card]}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              !canOpenFile ? (
                <div {...props(text.base, styles.header)}>{header}</div>
              ) : (
                <a
                  href={file.url}
                  onClick={(event) => {
                    event.preventDefault();
                    scope.onOpenFile?.({ path: file.path });
                  }}
                  {...props(text.base, styles.header, styles.headerLink, focus.ringInset)}
                >
                  {header}
                </a>
              )
            }
          />
          <TooltipContent>{path}</TooltipContent>
        </Tooltip>
        <div
          data-tool-body
          {...props(toolCardStyles.framedBody, expandable && !open && styles.cardBodyCollapsed)}
        >
          <EditDiffBody edit={fullEdit} variant="card" />
        </div>
        {expandable && (
          <Collapsible.Trigger
            variant="plain"
            aria-label={open ? "Collapse edit diff" : "Expand edit diff"}
            xstyle={[styles.expand, open && styles.expandOpen, focus.ringInset]}
          >
            <span {...props(styles.headerIcon, open && styles.expandIconOpen)}>
              <Icon name="chevron-down" size="sm" />
            </span>
          </Collapsible.Trigger>
        )}
      </Collapsible.Root>
    );
  }

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={handleOpenChange}
      disabled={!hasDiff}
      xstyle={toolCardStyles.stack}
    >
      <Collapsible.Trigger
        variant="plain"
        nativeButton={false}
        render={<div />}
        xstyle={[
          styles.line,
          hasDiff && styles.lineToggle,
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
              !canOpenFile ? (
                <span {...props(styles.file)}>{name}</span>
              ) : (
                <a
                  href={file.url}
                  onClick={(event) => {
                    event.preventDefault();
                    scope.onOpenFile?.({ path: file.path });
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
        {hasDiff && <Collapsible.Chevron size="2xs" xstyle={styles.chevron} />}
      </Collapsible.Trigger>
      {hasDiff && (
        <Collapsible.Panel data-tool-body>
          <EditDiffBody edit={fullEdit} variant="inline" />
        </Collapsible.Panel>
      )}
    </Collapsible.Root>
  );
}
