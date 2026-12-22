import { Toast } from "@base-ui/react/toast";
import type { ToastManager, ToastManagerAddOptions } from "@base-ui/react/toast";
import { create, keyframes, props } from "@stylexjs/stylex";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";

import { hairline } from "./styles/hairline.stylex.ts";
import {
  button,
  control,
  glyph,
  layer,
  radius,
  space,
  toast as toastSize,
} from "./styles/schema.stylex.ts";
import { intent } from "./surface-theme.ts";
import { text } from "./styles/text.stylex.ts";
import { appearance, motion, role, shadow, type } from "./styles/vars.stylex.ts";
import { Button, buttonStyle } from "./button.tsx";
import { Icon } from "./icon.tsx";
import { Spinner } from "./spinner.tsx";
import { useMountEffect } from "./use-mount-effect.ts";

/** What Nyte stores on each toast. `toast.add` fills it in. */
export interface ToastData {
  /** When the toast was last added, in milliseconds since the epoch. */
  readonly at?: number;
  /** How many times the toast was added while it showed, counting the first. */
  readonly count?: number;
}

/** What `toast.add` takes, such as `type`, `title`, `description` and `actionProps`. */
export type ToastOptions = ToastManagerAddOptions<ToastData>;

const WIDTH = `min(${toastSize.width}, calc(100vw - 2 * ${space.s4}))`;

const AT_CORNER = "translateY(16px) scale(0.92)";

const COLLAPSED =
  "translateX(var(--toast-swipe-movement-x)) translateY(calc(var(--toast-swipe-movement-y) - var(--toast-index) * var(--_peek))) scale(var(--_scale))";

const EXPANDED =
  "translateX(var(--toast-swipe-movement-x)) translateY(calc(var(--toast-swipe-movement-y) - var(--toast-offset-y) - var(--toast-index) * var(--_gap)))";

const bumpOdd = keyframes({ "0%": { scale: 1 }, "50%": { scale: 1.02 }, "100%": { scale: 1 } });

const bumpEven = keyframes({ from: { scale: 1 }, "50%": { scale: 1.02 }, to: { scale: 1 } });

const styles = create({
  viewport: {
    position: "fixed",
    zIndex: layer.toast,
    width: WIDTH,
    marginBlock: 0,
    marginInline: 0,
    padding: 0,
    pointerEvents: "none",
    outline: "none",
    fontFamily: type.fontSans,
  },
  placed: {
    insetBlockEnd: space.s5,
    insetInlineEnd: space.s5,
  },
  above: (anchor: string) => ({
    positionAnchor: anchor,
    insetBlockEnd: `calc(anchor(top, ${space.s2}) + ${space.s3})`,
  }),
  root: {
    "--nyte-hairline-elevation": shadow.shadowLg,
    "--_gap": space.s2,
    "--_peek": space.s2,
    "--_scale": "max(0, 1 - var(--toast-index) * 0.05)",
    position: "fixed",
    zIndex: "calc(100 - var(--toast-index))",
    boxSizing: "border-box",
    width: "max-content",
    minWidth: toastSize.minWidth,
    maxWidth: {
      default: `calc(${WIDTH} - min(1, var(--toast-index)) * (${WIDTH} - ${toastSize.minWidth}))`,
      "[data-expanded]": WIDTH,
    },
    height: {
      default: "var(--toast-frontmost-height, var(--toast-height))",
      "[data-expanded]": "var(--toast-height)",
    },
    interpolateSize: "numeric-only",
    overflow: "clip",
    pointerEvents: "auto",
    borderRadius: radius.control,
    backgroundColor: role.bgElevated,
    color: role.contentPrimary,
    userSelect: "none",
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 1,
    outlineColor: appearance.focusRing,
    outlineOffset: 0,
    transformOrigin: "bottom center",
    transform: {
      default: COLLAPSED,
      "[data-expanded]": EXPANDED,
      "[data-starting-style]": AT_CORNER,
      "[data-ending-style]": {
        default: AT_CORNER,
        "[data-swipe-direction='right']": "translateX(calc(var(--toast-swipe-movement-x) + 110%))",
        "[data-swipe-direction='down']": "translateY(calc(var(--toast-swipe-movement-y) + 110%))",
      },
    },
    opacity: {
      default: 1,
      "[data-starting-style]": 0,
      "[data-ending-style]": 0,
      "[data-limited]": 0,
    },
    transitionProperty: "transform, opacity, height",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
  bump: (odd: boolean) => ({
    animationName: {
      default: odd ? bumpOdd : bumpEven,
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    animationDuration: "300ms",
    animationTimingFunction: motion.easeOut,
  }),
  bridge: {
    "::before": {
      content: '""',
      position: "absolute",
      insetBlockEnd: "100%",
      insetInline: 0,
      height: `calc(${space.s2} + 1px)`,
    },
  },
  content: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.s2,
    boxSizing: "border-box",
    minHeight: control.heightMd,
    paddingBlock: space.s1_5,
    paddingInlineStart: space.s3,
    paddingInlineEnd: space.s1_5,
    "--_first-line": `calc((${type.leadingBase} - ${control.heightSm}) / 2)`,
    opacity: { default: 1, "[data-behind]:not([data-expanded])": 0 },
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  stacked: { paddingBlock: space.s2_5 },
  glyph: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: glyph.md,
    height: type.leadingBase,
    color: role.contentAccent,
  },
  plainGlyph: { color: role.contentSecondary },
  loadingGlyph: { color: role.contentPrimary },
  words: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0 },
  headline: { textWrap: "pretty", overflowWrap: "anywhere" },
  title: {
    display: "inline",
    margin: 0,
    fontWeight: type.weightMedium,
    fontVariantNumeric: "tabular-nums",
  },
  count: {
    marginInlineStart: space.s1_5,
    color: role.contentTertiary,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  description: {
    margin: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
    overflowWrap: "anywhere",
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
    marginBlock: "var(--_first-line)",
    marginInlineStart: space.s2,
  },
  actionsBelow: {
    marginBlock: 0,
    marginBlockStart: space.s1_5,
    marginInlineStart: `calc(-1 * ${button.paddingInlineSm})`,
  },
  copy: { display: "inline-grid" },
  copyLabel: {
    gridArea: "1 / 1",
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
  },
  copyHidden: { visibility: "hidden" },
  close: { flexShrink: 0, marginBlock: "var(--_first-line)" },
});

const STATUS_ICON = new Map(
  Object.entries({
    success: { intent: intent.success, name: "circle-check" },
    error: { intent: intent.danger, name: "circle-x" },
    warning: { intent: intent.warning, name: "triangle-alert" },
    info: { intent: intent.primary, name: "circle-info" },
  } as const),
);

function ToastGlyph({ type: kind }: { readonly type: string | undefined }): ReactElement {
  if (kind === "loading") {
    return (
      <span {...props(styles.glyph, styles.loadingGlyph)}>
        <Spinner />
      </span>
    );
  }
  const status = kind === undefined ? undefined : STATUS_ICON.get(kind);

  if (status === undefined) {
    return (
      <span {...props(styles.glyph, styles.plainGlyph)}>
        <Icon name="circle-info" size="md" />
      </span>
    );
  }

  return (
    <span {...props(status.intent, styles.glyph)}>
      <Icon name={status.name} size="md" />
    </span>
  );
}

function copyText(title: ReactNode, description: ReactNode): string | undefined {
  if (typeof title !== "string") return undefined;

  return typeof description === "string" ? `${title}\n${description}` : title;
}

function CopyButton({ value }: { readonly value: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);

  useMountEffect(() => () => clearTimeout(reset.current));

  const copy = async () => {
    await navigator.clipboard.writeText(value);
    clearTimeout(reset.current);
    setCopied(true);
    reset.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      {...buttonStyle("ghost", "sm", { xstyle: styles.copy })}
    >
      <span {...props(styles.copyLabel, copied && styles.copyHidden)}>Copy error</span>
      <span {...props(styles.copyLabel, !copied && styles.copyHidden)}>
        <Icon name="checkmark" size="xs" />
        Copied
      </span>
    </button>
  );
}

function ToastCards({ above }: { readonly above: string | undefined }): ReactElement[] {
  return Toast.useToastManager<ToastData>().toasts.map((item) => {
    const copy = item.type === "error" ? copyText(item.title, item.description) : undefined;
    const count = item.data?.count ?? 1;
    const stacked =
      item.description !== undefined && item.description !== null && item.description !== "";
    const actions = (item.actionProps !== undefined || copy !== undefined) && (
      <div {...props(styles.actions, stacked && styles.actionsBelow)}>
        {copy !== undefined && <CopyButton value={copy} />}
        <Toast.Action {...buttonStyle("ghost", "sm", {})} />
      </div>
    );

    return (
      <Toast.Root
        key={item.id}
        toast={item}
        swipeDirection={["down", "right"]}
        data-slot="toast"
        {...props(
          styles.root,
          styles.placed,
          above !== undefined && styles.above(above),
          count > 1 && styles.bump(count % 2 === 1),
          styles.bridge,
          hairline.floatingRing,
        )}
      >
        <Toast.Content {...props(styles.content, stacked && styles.stacked)}>
          <ToastGlyph type={item.type} />
          <div {...props(styles.words)}>
            <div {...props(text.base, styles.headline)}>
              <Toast.Title {...props(text.base, styles.title)} />
              {count > 1 && <span {...props(text.xs, styles.count)}>×{count}</span>}
            </div>
            <Toast.Description {...props(text.sm, styles.description)} />
            {stacked && actions}
          </div>
          {!stacked && actions}
          <Toast.Close
            render={
              <Button
                size="sm"
                iconOnly
                icon="close"
                aria-label="Dismiss notification"
                xstyle={styles.close}
              />
            }
          />
        </Toast.Content>
      </Toast.Root>
    );
  });
}

const manager = Toast.createToastManager<ToastData>();

let resurfacing = false;

let front: readonly string[] = [];

function add(options: ToastOptions): string {
  const at = Date.now();

  if (options.id !== undefined) return open(options.id, options, at, 1);

  const id = `said:${[options.type, options.title, options.description].map(String).join("\n")}`;

  if (repeatLive(id, options, at)) return id;

  return open(id, options, at, 1);
}

function repeatLive(id: string, options: ToastOptions, at: number): boolean {
  let count: number | undefined;
  const buried = front[0] !== id;

  manager.update(id, (previous) => {
    count = (previous.data?.count ?? 1) + 1;

    return buried ? {} : stamped(id, options, at, count);
  });

  if (count === undefined) return false;

  if (buried) {
    resurfacing = true;
    manager.close(id);
    resurfacing = false;
    open(id, options, at, count);
  }

  return true;
}

function open(id: string, options: ToastOptions, at: number, count: number): string {
  if (!front.includes(id)) front = [id, ...front];

  return manager.add({ ...stamped(id, options, at, count), id });
}

function stamped(id: string, options: ToastOptions, at: number, count: number): ToastOptions {
  const stays = options.type === "warning" || options.type === "error";
  const data = { ...options.data, at, count };

  return {
    ...options,
    timeout: options.timeout ?? (stays ? 0 : undefined),
    data,
    onClose: () => {
      front = front.filter((item) => item !== id);

      if (resurfacing) return;
      options.onClose?.();
    },
  };
}

/**
 * Shows and closes toasts from anywhere. Adding an identical toast while it shows counts it up
 * instead of stacking a copy. A `warning` or `error` stays until it is dismissed unless its
 * `timeout` says otherwise.
 */
export const toast: ToastManager<ToastData> = { ...manager, add };

/** Connects `toast` to the toasts on screen and shows at most three at a time. Wrap the app in one. */
export function ToastProvider({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <Toast.Provider toastManager={toast} limit={3}>
      {children}
    </Toast.Provider>
  );
}

let stacks: readonly string[] = [];

const stackListeners = new Set<() => void>();

function notifyStacks(): void {
  for (const listener of stackListeners) listener();
}

function subscribeStacks(listener: () => void): () => void {
  stackListeners.add(listener);

  return () => stackListeners.delete(listener);
}

function registerStack(id: string): () => void {
  stacks = [...stacks, id];
  notifyStacks();

  return () => {
    stacks = stacks.filter((item) => item !== id);
    notifyStacks();
  };
}

/**
 * Where the toasts show: stacked up from the window's bottom end corner. `above` names the CSS
 * anchor of an element at the window's bottom that the stack stays clear of, such as a composer.
 * Only the first stack mounted shows toasts.
 */
export function ToastStack({ above }: { readonly above?: string }): ReactElement | null {
  const id = useId();
  const owner = useSyncExternalStore(
    subscribeStacks,
    () => stacks[0],
    () => undefined,
  );

  useMountEffect(() => registerStack(id));

  if (owner !== id) return null;

  return (
    <Toast.Portal>
      <Toast.Viewport
        data-slot="toast-viewport"
        {...props(styles.viewport, styles.placed, above !== undefined && styles.above(above))}
      >
        <ToastCards above={above} />
      </Toast.Viewport>
    </Toast.Portal>
  );
}
