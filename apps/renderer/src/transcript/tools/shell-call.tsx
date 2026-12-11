import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import type { ButtonSize } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { useCopyConfirmation } from "../../components/copy-confirmation.ts";
import { MorphText } from "../../components/morph-text.tsx";
import { activityStyles } from "../activity.stylex.ts";
import { condensedCommand, entrySpokenText, formatDuration, toolVerbs } from "../presentation.ts";
import type { ToolCallDensity, ToolClass } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { useTranscriptScope } from "../transcript-context.tsx";
import { terminalText } from "./terminal-text.ts";
import { toolCardStyles } from "./tool-card.tsx";
import { ToolOutcome, toolLineStyles } from "./tool-line.tsx";

type ShellToolClass = Extract<ToolClass, { readonly kind: "shell" }>;

type ShellTokenType =
  | "whitespace"
  | "string"
  | "variable"
  | "operator"
  | "flag"
  | "command"
  | "text";

interface ShellToken {
  readonly type: ShellTokenType;
  readonly text: string;
}

const SHELL_TOKEN =
  /"(?:[^"\\]|\\.)*"|'[^']*'|\$\{[^}]+\}|\$\w+|&&|\|\||>>|[|;><]|--?\w[\w-]*|\s+|\S+/gu;

const SEPARATOR = /^(?:&&|\|\||[|;])$/u;

const PREVIEW_LINES = 5;

const PREVIEW_CHARS = 2000;

const MONO = {
  margin: 0,
  fontFamily: type.fontMono,
  fontSize: type.fontCode,
  lineHeight: type.leadingSm,
  letterSpacing: "normal",
  color: role.contentSecondary,
  whiteSpace: "pre-wrap",
  overflowWrap: "break-word",
  userSelect: "text",
} as const;

const styles = create({
  panel: { paddingTop: space.s1 },
  body: {
    position: "relative",
    overflow: "clip",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
  },
  bodyMenu: { position: "absolute", top: 6, insetInlineEnd: 6, zIndex: 1 },
  scroll: { overflowY: "auto", overscrollBehavior: "auto" },
  scrollLine: { maxHeight: 200 },
  scrollCard: { maxHeight: "min(480px, 60vh)" },
  command: { ...MONO, display: "block", paddingBlock: space.s1_5, paddingInline: space.s2_5 },
  commandWithMenu: { paddingInlineEnd: `calc(${space.s1} + 28px)` },
  prompt: { userSelect: "none" },
  output: {
    ...MONO,
    display: "block",
    paddingTop: 0,
    paddingInline: space.s2,
    paddingBottom: space.s1_5,
  },
  facts: {
    display: "block",
    paddingInline: space.s2,
    paddingBottom: space.s1_5,
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    fontSize: type.fontXs,
    lineHeight: type.leadingSm,
    letterSpacing: "normal",
    fontVariantNumeric: "tabular-nums",
    userSelect: "text",
  },
  card: {
    "--_icon-default": {
      default: "inline-flex",
      ":hover": { [media.hover]: "none" },
    },
    "--_icon-hover": {
      default: "none",
      ":hover": { [media.hover]: "inline-flex" },
    },
    "--_actions": {
      default: 0,
      ":hover": { [media.hover]: 1 },
      ":focus-within": 1,
    },
  },
  headerRow: { position: "relative", display: "flex", minWidth: 0 },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    flexGrow: 1,
    minWidth: 0,
    paddingBlock: space.s1_5,
    paddingInlineStart: space.s2,
    paddingInlineEnd: space.s8,
    color: role.contentSecondary,
    fontFamily: type.fontSans,
    whiteSpace: "nowrap",
    userSelect: "none",
  },
  iconSwap: { display: "inline-flex", flexShrink: 0 },
  iconDefault: { display: "var(--_icon-default)" },
  iconHover: { display: "var(--_icon-hover)", color: role.contentTertiary },
  description: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  headerActions: {
    position: "absolute",
    top: "50%",
    insetInlineEnd: 4,
    display: "flex",
    alignItems: "center",
    transform: "translateY(-50%)",
    opacity: "var(--_actions)",
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  preview: {
    display: "flex",
    flexDirection: "column-reverse",
    width: "100%",
    maxHeight: `calc(${String(PREVIEW_LINES)} * ${type.leadingSm} + 6px)`,
    paddingTop: space.s1_5,
    overflow: "clip",
    cursor: appearance.cursorInteractive,
    maskImage: {
      default: null,
      "[data-overflow]": "linear-gradient(to bottom, transparent 0, black 16px)",
    },
  },
  previewText: { flexShrink: 0, width: "100%", minWidth: 0 },
});

const tokenStyles = create({
  command: { color: role.contentSecondary },
  flag: { color: role.contentSecondary },
  string: { color: role.contentSecondary },
  variable: { color: role.contentPrimary },
  operator: { color: role.contentPrimary },
  text: { color: role.contentPrimary },
});

function shellTokens(command: string): readonly ShellToken[] {
  let expectCommand = true;

  return Array.from(command.matchAll(SHELL_TOKEN), ([tokenText]): ShellToken => {
    if (/^\s+$/u.test(tokenText)) return { type: "whitespace", text: tokenText };

    if (tokenText.startsWith('"') || tokenText.startsWith("'")) {
      expectCommand = false;

      return { type: "string", text: tokenText };
    }

    if (tokenText.startsWith("$")) {
      expectCommand = false;

      return { type: "variable", text: tokenText };
    }

    if (SEPARATOR.test(tokenText)) {
      expectCommand = true;

      return { type: "operator", text: tokenText };
    }

    if (tokenText.startsWith(">") || tokenText.startsWith("<")) {
      return { type: "operator", text: tokenText };
    }

    if (/^-\w/u.test(tokenText)) {
      expectCommand = false;

      return { type: "flag", text: tokenText };
    }

    if (expectCommand) {
      expectCommand = false;

      return { type: "command", text: tokenText };
    }

    return { type: "text", text: tokenText };
  });
}

function outputTail(textValue: string) {
  let breaks = 0;

  for (let index = textValue.length - 1; index >= 0; index -= 1) {
    if (textValue[index] !== "\n") continue;
    breaks += 1;

    if (breaks === PREVIEW_LINES) {
      const tail = textValue.slice(index + 1);

      return { text: tail.slice(-PREVIEW_CHARS), clipped: true };
    }
  }

  return { text: textValue.slice(-PREVIEW_CHARS), clipped: textValue.length > PREVIEW_CHARS };
}

function CommandCode({
  tokens,
  withMenu,
}: {
  readonly tokens: readonly ShellToken[];
  readonly withMenu: boolean;
}): ReactElement {
  return (
    <code {...props(styles.command, withMenu && styles.commandWithMenu)}>
      <span {...props(styles.prompt)}>$ </span>
      {tokens.map((token, index) =>
        token.type === "whitespace" ? (
          token.text
        ) : (
          <span
            key={index}
            {...props(
              token.type === "command" && surfaceTheme.orange,
              token.type === "flag" && surfaceTheme.teal,
              token.type === "string" && surfaceTheme.pink,
              token.type === "variable" && surfaceTheme.green,
              tokenStyles[token.type],
            )}
          >
            {token.text}
          </span>
        ),
      )}
    </code>
  );
}

function ShellAction({
  label,
  tip = label,
  icon,
  size,
  onClick,
}: {
  readonly label: string;
  readonly tip?: string;
  readonly icon: IconName;
  readonly size: ButtonSize;
  readonly onClick: () => void;
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size={size}
            iconOnly
            icon={icon}
            aria-label={label}
            onClick={onClick}
          />
        }
      />
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

function CopyCommand({ command }: { readonly command: string }): ReactElement {
  const { copied, copy } = useCopyConfirmation();

  return (
    <ShellAction
      label="Copy command"
      tip={copied ? "Copied" : "Copy command"}
      icon={copied ? "checkmark" : "copy"}
      size="xs"
      onClick={() => copy(command)}
    />
  );
}

function FollowScroll({
  follow,
  height,
  children,
}: {
  readonly follow: string | undefined;
  readonly height: "line" | "card";
  readonly children: React.ReactNode;
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- pins the output to the bottom before paint
  useLayoutEffect(() => {
    const element = ref.current;

    if (follow === undefined || element === null) return;
    element.scrollTop = element.scrollHeight;
  }, [follow]);

  return (
    <div
      ref={ref}
      data-nyte-scrollport
      {...props(styles.scroll, height === "line" ? styles.scrollLine : styles.scrollCard)}
    >
      {children}
    </div>
  );
}

function OutputPreview({ output }: { readonly output: string }): ReactElement {
  const rootRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const tail = outputTail(output);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- observes the output size for the overflow fade
  useLayoutEffect(() => {
    const root = rootRef.current;
    const textNode = textRef.current;

    if (root === null || textNode === null) return undefined;

    const sync = (): void => {
      root.toggleAttribute("data-overflow", tail.clipped || root.scrollHeight > root.clientHeight);
    };

    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(textNode);

    return () => observer.disconnect();
  }, [tail.clipped]);

  return (
    <Collapsible.Trigger
      ref={rootRef}
      variant="plain"
      aria-label="Show full command output"
      xstyle={[toolCardStyles.framedBody, styles.preview, focus.ringInset]}
    >
      <span ref={textRef} {...props(styles.output, styles.previewText)}>
        {tail.text}
      </span>
    </Collapsible.Trigger>
  );
}

export function ShellCallView({
  tool,
  toolClass,
  cwd,
  density,
  durationMs,
}: {
  readonly tool: StepToolData;
  readonly toolClass: ShellToolClass;
  readonly cwd: string | undefined;
  readonly density: ToolCallDensity;
  readonly durationMs?: number;
}): ReactElement {
  const scope = useTranscriptScope();
  const [open, setOpen] = useState(false);
  const [loadedOutput, setLoadedOutput] = useState<string | undefined>(undefined);

  const { status } = tool;
  const running = status.tense === "running";
  const verbs = toolVerbs(toolClass);
  const rawVerb = status.tense === "none" ? undefined : verbs[status.tense];

  const rawOutput =
    loadedOutput ??
    (running
      ? (tool.liveOutput ?? "")
      : (entrySpokenText(tool.resultEntry) || tool.step.text || ""));

  const output = terminalText(rawOutput).trim();
  const tokens = shellTokens(toolClass.command);
  const description = toolClass.description?.trim() ?? "";

  const label =
    description === ""
      ? condensedCommand(toolClass.command, cwd)
      : `${description.charAt(0).toUpperCase()}${description.slice(1)}`;

  const verb = description === "" ? rawVerb : undefined;
  const heading = verb === undefined ? label : `${verb} ${label}`;
  const follow = running ? output : undefined;

  const handleOpenChange = (next: boolean): void => {
    setOpen(next);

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

  const body = (withMenu: boolean): ReactElement => (
    <>
      <CommandCode tokens={tokens} withMenu={withMenu} />
      {output !== "" && <pre {...props(styles.output)}>{output}</pre>}
      {durationMs !== undefined && (
        <span {...props(styles.facts)}>{formatDuration(durationMs)}</span>
      )}
    </>
  );

  if (density === "detailed") {
    return (
      <Collapsible.Root
        open={open}
        onOpenChange={handleOpenChange}
        xstyle={[toolCardStyles.card, toolCardStyles.framed, styles.card]}
      >
        <div {...props(styles.headerRow)}>
          <Collapsible.Trigger
            variant="plain"
            xstyle={[
              text.base,
              styles.header,
              status.tone === "stopped" && toolLineStyles.dimmedText,
              focus.ringInset,
            ]}
          >
            <span aria-hidden="true" {...props(styles.iconSwap)}>
              <span {...props(styles.iconDefault)}>
                <Icon name="console" size="sm" />
              </span>
              <span {...props(styles.iconHover)}>
                <Icon name={open ? "chevron-down" : "chevron-right"} size="sm" />
              </span>
            </span>
            <span {...props(styles.description, running && activityStyles.shimmer)}>{heading}</span>
            <ToolOutcome status={status} />
          </Collapsible.Trigger>
          <span {...props(styles.headerActions)}>
            <CopyCommand command={toolClass.command} />
          </span>
        </div>
        {open ? (
          <div
            data-tool-body
            role="region"
            aria-label="Command output"
            {...props(toolCardStyles.framedBody)}
          >
            <FollowScroll follow={follow} height="card">
              {body(false)}
            </FollowScroll>
          </div>
        ) : (
          output !== "" && <OutputPreview output={output} />
        )}
      </Collapsible.Root>
    );
  }

  return (
    <Collapsible.Root open={open} onOpenChange={handleOpenChange} xstyle={toolCardStyles.stack}>
      <Collapsible.Trigger
        variant="plain"
        xstyle={[
          toolLineStyles.line,
          toolLineStyles.clickable,
          status.tone === "stopped" && toolLineStyles.dimmed,
          focus.ringInset,
        ]}
      >
        {verb !== undefined && (
          <span {...props(toolLineStyles.action, running && activityStyles.shimmer)}>
            <MorphText text={verb} />
          </span>
        )}
        <span {...props(toolLineStyles.details)}>{label}</span>
        <ToolOutcome status={status} />
        <Collapsible.Chevron size="xs" xstyle={toolLineStyles.chevron} />
      </Collapsible.Trigger>
      <Collapsible.Panel
        data-tool-body
        role="region"
        aria-label="Command output"
        xstyle={styles.panel}
      >
        <div {...props(styles.body)}>
          <span {...props(styles.bodyMenu)}>
            <CopyCommand command={toolClass.command} />
          </span>
          <FollowScroll follow={follow} height="line">
            {body(true)}
          </FollowScroll>
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
