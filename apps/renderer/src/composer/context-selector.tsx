import { Button, buttonGlyphSize } from "@nyte-ai/ui/button";
import type { ButtonProps } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import type { KbdProps } from "@nyte-ai/ui/kbd";
import { Menu, MenuContent, MenuTrigger } from "@nyte-ai/ui/menu";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import { useEffectEvent, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { contextStyles } from "./context-selector.stylex.ts";

export type ContextSize = "xs" | "md";

export interface ContextAction {
  readonly id: "select-workspace" | "select-environment" | "select-model";
  readonly label: string;
  readonly key: string;
  readonly chord: "primary" | "primary-shift";
}

export const CONTEXT_ACTIONS = {
  selectWorkspace: {
    id: "select-workspace",
    label: "Select Workspace",
    key: ".",
    chord: "primary",
  },
  selectEnvironment: {
    id: "select-environment",
    label: "Select Environment",
    key: ".",
    chord: "primary-shift",
  },
  selectModel: {
    id: "select-model",
    label: "Select Model",
    key: "/",
    chord: "primary",
  },
} as const satisfies Record<string, ContextAction>;

export function contextActionKeys(action: ContextAction, mac: boolean): string[] {
  const primary = mac ? "⌘" : "Ctrl";
  const shift = mac ? "⇧" : "Shift";
  const key = action.key.toUpperCase();

  return action.chord === "primary-shift" ? [shift, primary, key] : [primary, key];
}

export function contextActionAriaShortcut(action: ContextAction, mac: boolean): string {
  return contextActionKeys(action, mac)
    .map((key) => {
      switch (key) {
        case "⌘":
          return "Meta";
        case "Ctrl":
          return "Control";
        case "⇧":
          return "Shift";
        default:
          return key;
      }
    })
    .join("+");
}

function matchesContextAction(event: KeyboardEvent, action: ContextAction, mac: boolean): boolean {
  if (event.defaultPrevented || event.isComposing || event.altKey) return false;
  const primary = mac ? event.metaKey : event.ctrlKey;

  if (!primary) return false;

  if (event.shiftKey !== (action.chord === "primary-shift")) return false;

  const pressed =
    event.code === "Period" ? "." : event.code === "Slash" ? "/" : event.key.toLowerCase();

  return pressed === action.key;
}

export function ContextHint({
  label,
  value,
  keys = [],
}: Partial<Pick<KbdProps, "keys">> & {
  readonly label: string;
  readonly value: string;
}): ReactElement {
  return (
    <>
      <div {...props(text.base, contextStyles.hintHeading)}>
        <span>{label}</span>
        {keys.length > 0 && (
          <span {...props(contextStyles.keys)}>
            {keys.map((key) => (
              <Kbd key={key} keys={[key]} variant="keycap" />
            ))}
          </span>
        )}
      </div>
      <div {...props(text.sm, contextStyles.hintValue, truncate, contextStyles.text)}>{value}</div>
    </>
  );
}

export function ContextTrigger({
  size,
  icon,
  value,
  chevron = true,
  ...rest
}: Omit<
  ButtonProps,
  "size" | "variant" | "icon" | "iconOnly" | "pill" | "children" | "aria-label" | "xstyle"
> & {
  readonly size: ContextSize;
  readonly icon?: IconName;
  readonly value: string;
  readonly chevron?: boolean;
}): ReactElement {
  return (
    <Button
      variant="ghost"
      size={size}
      xstyle={[contextStyles.controlLayout, size === "xs" && contextStyles.footerLayout]}
      {...rest}
    >
      {icon !== undefined && (
        <span {...props(contextStyles.icon)}>
          <Icon name={icon} size={buttonGlyphSize(size, false)} />
        </span>
      )}
      <span {...props(truncate, contextStyles.text)}>{value}</span>
      {chevron && (
        <span {...props(contextStyles.icon)}>
          <Icon name="chevron-down" size={size === "xs" ? "2xs" : "xs"} />
        </span>
      )}
    </Button>
  );
}

export function ContextSelector({
  action,
  value,
  icon,
  size = "md",
  active,
  footer,
  children,
}: {
  readonly action: ContextAction;
  readonly value: string;
  readonly icon?: IconName;
  readonly size?: ContextSize;
  readonly active: boolean;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const mac = getShellBridge().platform === "darwin";
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <Menu open={open} onOpenChange={setOpen}>
      {active && (
        <ContextShortcut
          action={action}
          mac={mac}
          onShortcut={() => {
            triggerRef.current?.focus();
            setOpen(true);
          }}
          onInactive={() => setOpen(false)}
        />
      )}
      <Tooltip disabled={open}>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ContextTrigger
                  ref={triggerRef}
                  size={size}
                  icon={icon}
                  value={value}
                  aria-keyshortcuts={contextActionAriaShortcut(action, mac)}
                />
              }
            />
          }
        />
        <TooltipContent side="top" xstyle={contextStyles.hint}>
          <ContextHint label={action.label} value={value} keys={contextActionKeys(action, mac)} />
        </TooltipContent>
      </Tooltip>
      <MenuContent side="top" footer={footer} xstyle={contextStyles.menu}>
        {children}
      </MenuContent>
    </Menu>
  );
}

function ContextShortcut({
  action,
  mac,
  onShortcut,
  onInactive,
}: {
  readonly action: ContextAction;
  readonly mac: boolean;
  readonly onShortcut: () => void;
  readonly onInactive: () => void;
}): null {
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (!matchesContextAction(event, action, mac)) return;

    event.preventDefault();
    onShortcut();
  });

  const release = useEffectEvent(onInactive);

  useMountEffect(() => {
    const listener = (event: KeyboardEvent): void => onKeyDown(event);
    window.addEventListener("keydown", listener);

    return () => {
      window.removeEventListener("keydown", listener);
      release();
    };
  });

  return null;
}
