import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@nyte-ai/ui/preview-card";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { control, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { MorphText } from "../../components/morph-text.tsx";
import { fileFromUrl } from "../../references/message-references.ts";
import { activityStyles } from "../activity.stylex.ts";
import {
  customTool,
  entrySpokenText,
  fileUrl,
  placeName,
  toolNoun,
  toolVerbs,
} from "../presentation.ts";
import type { CustomTool, ToolClass, ToolStatus, ToolTense } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { useTranscriptScope } from "../transcript-context.tsx";
import { toolCardStyles } from "./tool-card.tsx";
import { ToolOutputText, excerptText, outputExcerpt } from "./tool-output.tsx";

type LineToolClass = Extract<ToolClass, { readonly kind: "read" | "list" | "custom" }>;

const COLOR_TRANSITION = {
  transitionProperty: "color",
  transitionDuration: {
    default: motion.durationFast,
    "@media (prefers-reduced-motion: reduce)": "0s",
  },
  transitionTimingFunction: motion.easeOut,
} as const;

export const toolLineStyles = create({
  line: {
    appearance: "none",
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    width: "100%",
    minWidth: 0,
    minHeight: control.heightSm,
    margin: 0,
    padding: 0,
    borderStyle: "none",
    backgroundColor: "transparent",
    color: "inherit",
    textDecoration: "none",
    textAlign: "start",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    userSelect: "none",
    cursor: "default",
    "--_action": role.contentSecondary,
    "--_details": role.contentTertiary,
    "--_chevron": "0",
    "--_chevron-color": role.contentQuaternary,
  },
  clickable: {
    cursor: appearance.cursorInteractive,
    "--_action": {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
    },
    "--_details": {
      default: role.contentTertiary,
      ":hover": { [media.hover]: role.contentSecondary },
    },
    "--_chevron": {
      default: "0",
      ":hover": { [media.hover]: "1" },
      ":focus-visible": "1",
      "[data-panel-open]": "1",
    },
    "--_chevron-color": {
      default: role.contentQuaternary,
      ":hover": { [media.hover]: role.contentTertiary },
      "[data-panel-open]": role.contentTertiary,
    },
  },
  dimmed: { "--_action": role.contentTertiary, "--_details": role.contentTertiary },
  dimmedText: { color: role.contentTertiary },
  action: { flexShrink: 0, color: "var(--_action)", ...COLOR_TRANSITION },
  actionOnly: { flexShrink: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  details: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: "var(--_details)",
    fontVariantNumeric: "tabular-nums",
    ...COLOR_TRANSITION,
  },
  strong: { color: "var(--_action)", ...COLOR_TRANSITION },
  outcome: { flexShrink: 0, color: role.contentSecondary },
  chevron: {
    color: "var(--_chevron-color)",
    opacity: "var(--_chevron)",
    transitionProperty: "color, opacity, transform",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  output: {
    boxSizing: "border-box",
    maxHeight: 280,
    marginBlock: space.s0_5,
    paddingBlock: space.s1,
    paddingInline: space.s2,
    overflowY: "auto",
    borderRadius: radius.control,
    backgroundColor: role.bgMutedTranslucent,
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    fontSize: type.fontXs,
    lineHeight: type.leadingSm,
    letterSpacing: "normal",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    userSelect: "text",
  },
  card: {
    width: 360,
    maxWidth: "var(--available-width)",
    maxHeight: 280,
    padding: space.s1,
    overflowY: "auto",
  },
  cardText: {
    paddingBlock: 0,
    paddingInline: space.s1,
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    fontSize: type.fontXs,
    lineHeight: type.leadingSm,
    letterSpacing: "normal",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
});

function lineCopy(toolClass: LineToolClass, cwd: string | undefined, tense: ToolTense): CustomTool {
  switch (toolClass.kind) {
    case "read":
    case "list": {
      const place = placeName(toolClass.path, cwd);

      return {
        verbs: toolVerbs(toolClass),
        detail: tense === "none" ? `${place} ${toolNoun(toolClass) ?? ""}` : place,
      };
    }

    case "custom": {
      const tool = customTool(toolClass.label);

      return tense === "none" && tool.name === undefined
        ? { ...tool, detail: toolClass.label }
        : tool;
    }
  }
}

export function ToolOutcome({ status }: { readonly status: ToolStatus }): ReactElement | null {
  if (status.word === undefined) return null;

  return (
    <span
      {...props(
        status.tone === "failure" && intent.danger,
        status.tone === "attention" && intent.warning,
        toolLineStyles.outcome,
        status.tone === "stopped" && toolLineStyles.dimmedText,
      )}
    >
      · {status.word}
    </span>
  );
}

export function ToolLineView({
  tool,
  toolClass,
  cwd,
}: {
  readonly tool: StepToolData;
  readonly toolClass: LineToolClass;
  readonly cwd: string | undefined;
}): ReactElement {
  const scope = useTranscriptScope();
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [loadedOutput, setLoadedOutput] = useState<string | undefined>(undefined);

  const { status } = tool;
  const running = status.tense === "running";
  const verbs = toolVerbs(toolClass);
  const verb = status.tense === "none" ? undefined : verbs[status.tense];

  const raw =
    loadedOutput ??
    (running
      ? (tool.liveOutput ?? "")
      : (entrySpokenText(tool.resultEntry) || tool.step.text || ""));
  const excerpt = outputExcerpt(raw.trimEnd());
  const copy = lineCopy(toolClass, cwd, status.tense);

  const file =
    toolClass.kind === "read" && status.tone === "success"
      ? fileFromUrl(fileUrl(toolClass.path, cwd) ?? "")
      : undefined;

  const canOpenFile = file !== undefined && scope?.onOpenFile !== undefined;
  const expandable = !canOpenFile && (excerpt.hidden > 0 || excerpt.head.trim() !== "");
  const hasDetails = copy.name !== undefined || copy.detail !== undefined;

  const handleOpenChange = (next: boolean): void => {
    setExpanded(next);
    setHovered(false);

    if (
      next &&
      loadedOutput === undefined &&
      tool.step.clipped !== undefined &&
      tool.step.clipped > 0 &&
      tool.step.result !== undefined &&
      scope !== undefined
    ) {
      void scope.readEntry(tool.step.result).then((entry) => {
        if (entry !== undefined) setLoadedOutput(entrySpokenText(entry));
      });
    }
  };

  const content: ReactNode = (
    <>
      {status.tense !== "none" && (
        <span
          {...props(
            toolLineStyles.action,
            !hasDetails && toolLineStyles.actionOnly,
            running && activityStyles.shimmer,
          )}
        >
          {hasDetails && verb !== undefined ? <MorphText text={verb} /> : verb}
        </span>
      )}
      {hasDetails && (
        <span {...props(toolLineStyles.details)}>
          {copy.name !== undefined && <span {...props(toolLineStyles.strong)}>{copy.name}</span>}
          {copy.server !== undefined && ` in ${copy.server}`}
          {copy.name === undefined && copy.detail}
        </span>
      )}
      <ToolOutcome status={status} />
    </>
  );

  const dimmed = status.tone === "stopped" && toolLineStyles.dimmed;

  if (canOpenFile) {
    return (
      <a
        href={file.url}
        onClick={(event) => {
          event.preventDefault();
          scope.onOpenFile?.({ path: file.path });
        }}
        {...props(toolLineStyles.line, toolLineStyles.clickable, dimmed, focus.ringInset)}
      >
        {content}
      </a>
    );
  }

  if (!expandable) {
    return <div {...props(toolLineStyles.line, dimmed)}>{content}</div>;
  }

  return (
    <Collapsible.Root
      xstyle={toolCardStyles.stack}
      open={expanded}
      onOpenChange={handleOpenChange}
    >
      <PreviewCard
        open={hovered && !expanded && !running}
        onOpenChange={(next, details) => {
          if (details.reason === "trigger-press" || details.reason === "outside-press") return;

          if (next && details.reason !== "trigger-hover") return;

          setHovered(next);
        }}
      >
        <PreviewCardTrigger
          render={
            <Collapsible.Trigger
              variant="plain"
              xstyle={[toolLineStyles.line, toolLineStyles.clickable, dimmed, focus.ringInset]}
            />
          }
        >
          {content}
          <Collapsible.Chevron size="xs" xstyle={toolLineStyles.chevron} />
        </PreviewCardTrigger>
        <PreviewCardContent side="bottom" align="start" sideOffset={8} xstyle={toolLineStyles.card}>
          <div {...props(toolLineStyles.cardText)}>{excerptText(excerpt)}</div>
        </PreviewCardContent>
      </PreviewCard>
      <Collapsible.Panel data-tool-body role="region" aria-label="Tool output">
        <div data-nyte-scrollport {...props(toolLineStyles.output)}>
          <ToolOutputText raw={raw} excerpt={excerpt} />
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
