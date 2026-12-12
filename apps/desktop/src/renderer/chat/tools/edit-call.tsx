import { create, props } from "@stylexjs/stylex";
import { tidyPath, toolNoun, toolVerbs } from "../presentation.ts";
import type { ToolMessage } from "../presentation.ts";
import type { ToolClass } from "../step-messages.ts";
import { editPatch } from "./edit-patch.ts";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { glyph, media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { appearance, motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { ChangeStats } from "../../shared/change-stats.tsx";
import { useFileOpener } from "../file-opener.ts";
import { activityStyles } from "../activity.stylex.ts";
import { toolCardStyles } from "./tool-card.tsx";
import { ToolOutcome } from "./tool-line.tsx";
import { basename, fileUrl, toolFacts } from "./tool-facts.ts";

type EditToolClass = Extract<ToolClass, { readonly kind: "edit" }>;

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
  message,
  toolClass,
  cwd,
}: {
  readonly message: ToolMessage;
  readonly toolClass: EditToolClass;
  readonly cwd: string | undefined;
}): ReactElement {
  const tool = toolFacts(message, { verbs: toolVerbs(toolClass) });
  const { status, running } = tool;
  const opener = useFileOpener();
  const [open, setOpen] = useState(false);
  const facts = editPatch(message);
  const path = tidyPath(toolClass.path, cwd);
  const name = basename(path);
  const verb = status.tone === "success" && facts?.created === true ? "Created" : tool.verb;

  const file = running ? undefined : fileUrl(toolClass.path, cwd);
  const openFile =
    file === undefined || opener === undefined ? undefined : () => opener(toolClass.path);

  const diff =
    facts === undefined || (facts.added === 0 && facts.removed === 0) ? undefined : facts;
  const stats = diff && <ChangeStats added={diff.added} removed={diff.removed} />;

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      disabled={diff?.patch === undefined}
      xstyle={toolCardStyles.stack}
    >
      <Collapsible.Trigger
        variant="plain"
        nativeButton={false}
        render={<div />}
        xstyle={[
          styles.line,
          diff?.patch !== undefined && styles.lineToggle,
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
        {diff?.patch !== undefined && <Collapsible.Chevron size="2xs" xstyle={styles.chevron} />}
      </Collapsible.Trigger>
    </Collapsible.Root>
  );
}
