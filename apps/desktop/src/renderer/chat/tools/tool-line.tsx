import { create, props } from "@stylexjs/stylex";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@nyte-ai/ui/preview-card";
import { control, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import {
  customTool,
  delegateSubject,
  fileUrl,
  placeName,
  toolFacts,
  toolNoun,
  toolVerbs,
} from "@nyte-ai/sdk/view";
import type { CustomTool, ToolClass, ToolMessage, ToolStatus, ToolTense } from "@nyte-ai/sdk/view";
import { useFileOpener } from "../open-file-context.ts";
import { activityStyles } from "../shimmer.stylex.ts";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolImages, toolImages } from "./tool-images.tsx";
import { ToolOutputText, excerptText, outputExcerpt } from "./tool-output.tsx";
import { useFullResult } from "./use-full-result.ts";
import { MorphText } from "../../shared/morph-text.tsx";

type LineToolClass = Extract<
  ToolClass,
  { readonly kind: "read" | "list" | "search" | "custom" | "delegate" }
>;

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
  code: { fontFamily: type.fontMono, fontSize: type.fontCode, letterSpacing: "normal" },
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

    case "search": {
      const place = toolClass.path === undefined ? undefined : placeName(toolClass.path, cwd);

      return tense === "none"
        ? { verbs: toolVerbs(toolClass), detail: `${toolClass.query} ${toolNoun(toolClass) ?? ""}` }
        : { verbs: toolVerbs(toolClass), name: toolClass.query, server: place };
    }

    case "delegate": {
      const subject = delegateSubject(toolClass);

      return {
        verbs: toolVerbs(toolClass),
        detail: tense === "none" ? `${subject} ${toolNoun(toolClass) ?? ""}` : subject,
      };
    }

    case "custom": {
      const tool = customTool(toolClass.label);

      if (tense === "none" && tool.name === undefined) return { ...tool, detail: toolClass.label };

      return toolClass.detail === undefined ? tool : { ...tool, detail: toolClass.detail };
    }

    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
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

/** A tool's line, and under it the images the call returned. */
export function ToolLineView(input: {
  message: ToolMessage;
  toolClass: LineToolClass;
  cwd: string | undefined;
}): ReactElement {
  const images = toolImages(input.message);

  if (images.length === 0) return <ToolLineRow {...input} />;

  return (
    <div {...props(toolCardStyles.stack)}>
      <ToolLineRow {...input} />
      <ToolImages images={images} />
    </div>
  );
}

function ToolLineRow({
  message,
  toolClass,
  cwd,
}: {
  message: ToolMessage;
  toolClass: LineToolClass;
  cwd: string | undefined;
}): ReactElement {
  const opener = useFileOpener();
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const state = useFullResult(message, expanded);
  const facts = toolFacts(message, {
    state,
    verbs: toolVerbs(toolClass),
    output: "progress-while-running",
  });
  const { status, running, output: raw } = facts;
  const excerpt = outputExcerpt(raw.trimEnd());
  const copy = lineCopy(toolClass, cwd, status.tense);

  const file =
    toolClass.kind === "read" && status.tone === "success"
      ? fileUrl(toolClass.path, cwd)
      : undefined;

  const open =
    file === undefined || opener === undefined || toolClass.kind !== "read"
      ? undefined
      : () => opener(toolClass.path);
  const expandable = open === undefined && (excerpt.hidden > 0 || excerpt.head.trim() !== "");
  const hasDetails = copy.name !== undefined || copy.detail !== undefined;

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
          {hasDetails && facts.verb !== undefined ? <MorphText text={facts.verb} /> : facts.verb}
        </span>
      )}
      {hasDetails && (
        <span {...props(toolLineStyles.details)}>
          {copy.name !== undefined && (
            <span
              {...props(toolLineStyles.strong, toolClass.kind === "search" && toolLineStyles.code)}
            >
              {copy.name}
            </span>
          )}
          {copy.server !== undefined && ` in ${copy.server}`}
          {copy.name === undefined && copy.detail}
        </span>
      )}
      <ToolOutcome status={status} />
    </>
  );

  const dimmed = status.tone === "stopped" && toolLineStyles.dimmed;

  if (open !== undefined) {
    return (
      <a
        href={file}
        onClick={(event) => {
          event.preventDefault();
          open();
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
      onOpenChange={(next) => {
        setExpanded(next);
        setHovered(false);
      }}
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
