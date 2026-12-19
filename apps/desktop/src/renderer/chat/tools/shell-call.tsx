import { create, props } from "@stylexjs/stylex";
import {
  condensedCommand,
  formatStepDuration,
  terminalText,
  toolFacts,
  toolVerbs,
} from "@nyte-ai/sdk/view";
import type { ToolClass, ToolPart } from "@nyte-ai/sdk/view";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { Button } from "@nyte-ai/ui/button";
import type { ButtonSize } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import type { IconName } from "@nyte-ai/ui/icon";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { activityStyles } from "../shimmer.stylex.ts";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome, toolLineStyles } from "./tool-line.tsx";
import { useFullResult } from "./use-full-result.ts";
import { useCopyConfirmation } from "../../lib/use-copy-confirmation.ts";
import { MorphText } from "../../shared/morph-text.tsx";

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

  return Array.from(command.matchAll(SHELL_TOKEN), ([text]): ShellToken => {
    if (/^\s+$/u.test(text)) return { type: "whitespace", text };

    if (text.startsWith('"') || text.startsWith("'")) {
      expectCommand = false;

      return { type: "string", text };
    }

    if (text.startsWith("$")) {
      expectCommand = false;

      return { type: "variable", text };
    }

    if (SEPARATOR.test(text)) {
      expectCommand = true;

      return { type: "operator", text };
    }

    if (text.startsWith(">") || text.startsWith("<")) return { type: "operator", text };

    if (/^-\w/u.test(text)) {
      expectCommand = false;

      return { type: "flag", text };
    }

    if (expectCommand) {
      expectCommand = false;

      return { type: "command", text };
    }

    return { type: "text", text };
  });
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
            // oxlint-disable-next-line react/no-array-index-key -- the tokens of one command line, which never change, are known by their place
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
  loading,
  onClick,
}: {
  readonly label: string;
  readonly tip?: string;
  readonly icon: IconName;
  readonly size: ButtonSize;
  readonly loading?: boolean;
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
            loading={loading}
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
  children,
}: {
  readonly follow: string | undefined;
  readonly children: ReactNode;
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- pins the output to the bottom before paint
  useLayoutEffect(() => {
    const element = ref.current;

    if (follow === undefined || element === null) return;
    element.scrollTop = element.scrollHeight;
  }, [follow]);

  return (
    <div ref={ref} data-nyte-scrollport {...props(styles.scroll, styles.scrollLine)}>
      {children}
    </div>
  );
}

/**
 * A shell command as one line, labelled with the agent's description or else the shortened command.
 * It opens to the command and its output, which streams in while the command runs.
 */
export function ShellCallView({
  call,
  toolClass,
  cwd,
}: {
  readonly call: ToolPart;
  readonly toolClass: ShellToolClass;
  readonly cwd: string | undefined;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const { status, running, durationMs, ...facts } = toolFacts(useFullResult(call, open), {
    verbs: toolVerbs(toolClass),
    output: "progress",
  });

  const output = terminalText(facts.output).trim();
  const tokens = shellTokens(toolClass.command);
  const description = toolClass.description?.trim() ?? "";

  const label =
    description === ""
      ? condensedCommand(toolClass.command, cwd)
      : `${description.charAt(0).toUpperCase()}${description.slice(1)}`;

  const verb = description === "" ? facts.verb : undefined;

  const follow = running ? output : undefined;

  const body = (withMenu: boolean): ReactElement => (
    <>
      <CommandCode tokens={tokens} withMenu={withMenu} />
      {output !== "" && <pre {...props(styles.output)}>{output}</pre>}
      {durationMs !== undefined && (
        <span {...props(styles.facts)}>{formatStepDuration(durationMs)}</span>
      )}
    </>
  );

  const line = (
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
  );

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} xstyle={toolCardStyles.stack}>
      {line}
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
          <FollowScroll follow={follow}>{body(true)}</FollowScroll>
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
