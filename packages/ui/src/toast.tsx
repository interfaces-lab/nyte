import { Toast } from "@base-ui/react/toast";
import type {
  ToastManager,
  ToastManagerAddOptions,
  ToastManagerPromiseOptions,
  ToastManagerUpdateOptions,
} from "@base-ui/react/toast";
import { create, keyframes, props } from "@stylexjs/stylex";
import { useId, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";

import { DefaultControlSize } from "./control-size.tsx";
import { floatingSurfaceStyles } from "./styles/floating-surface.stylex.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import {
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
import { useCopyConfirmation } from "./use-copy-confirmation.ts";
import { useMountEffect } from "./use-mount-effect.ts";

/** `toast.add` fills it in. */
export interface ToastData {
  /** When the toast was last added, in milliseconds since the epoch. */
  readonly at?: number;
  /** How many times the toast was added while it showed, counting the first. */
  readonly count?: number;
}

export type ToastOptions = ToastManagerAddOptions<ToastData>;

const LINES = 3;

const TEXT_HEIGHT = `calc(${String(LINES)} * ${type.leadingBase})`;

const WIDTH = `min(${toastSize.width}, calc(100vw - 2 * ${space.s4}))`;

const AT_CORNER = "translateY(16px) scale(0.92)";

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
  root: {
    "--nyte-hairline-elevation": shadow.shadowLg,
    position: "fixed",
    zIndex: "calc(100 - var(--toast-index))",
    boxSizing: "border-box",
    width: WIDTH,
    pointerEvents: "auto",
    borderRadius: radius.control,
    color: role.contentPrimary,
    userSelect: "none",
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 1,
    outlineColor: appearance.focusRing,
    outlineOffset: 0,
    transformOrigin: "bottom center",
    transform: {
      default: `translateX(var(--toast-swipe-movement-x)) translateY(calc(var(--toast-swipe-movement-y) - var(--toast-index) * ${space.s2})) scale(max(0, 1 - var(--toast-index) * 0.05))`,
      "[data-expanded]": `translateX(var(--toast-swipe-movement-x)) translateY(calc(var(--toast-swipe-movement-y) - var(--toast-offset-y) - var(--toast-index) * ${space.s2}))`,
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
    transitionProperty: "transform, opacity",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
  behind: { height: { default: "var(--toast-frontmost-height)", "[data-expanded]": "auto" } },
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
    "--_clamp": { default: LINES, "[data-expanded]": "none" },
    "--_overflow": { default: "clip", "[data-expanded]": "auto" },
    display: "flex",
    alignItems: "center",
    gap: space.s3,
    paddingBlock: space.s2_5,
    paddingInlineStart: space.s3,
    paddingInlineEnd: space.s2_5,
    opacity: { default: 1, "[data-behind]:not([data-expanded])": 0 },
    pointerEvents: { default: null, "[data-behind]:not([data-expanded])": "none" },
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
  },
  message: { display: "flex", alignItems: "flex-start", gap: space.s2, flex: 1, minWidth: 0 },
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
  words: {
    display: "-webkit-box",
    flex: 1,
    maxHeight: TEXT_HEIGHT,
    overflow: "var(--_overflow)",
    overflowWrap: "anywhere",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: "var(--_clamp)",
  },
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
  description: { margin: 0, color: role.contentSecondary, lineHeight: type.leadingBase },
  controls: { display: "flex", alignItems: "center", gap: space.s1, flexShrink: 0 },
  cornerControls: {
    flexDirection: "column",
    alignItems: "flex-end",
    justifyContent: "space-between",
    height: `max(${TEXT_HEIGHT}, 2 * ${control.heightSm} + ${space.s1})`,
  },
  tools: { display: "flex", gap: space.s0_5 },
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

const COPY = {
  idle: { icon: "copy", label: "Copy error" },
  copied: { icon: "checkmark", label: "Copied" },
  failed: { icon: "circle-x", label: "Couldn't copy" },
} as const;

function CopyButton({ value }: { readonly value: string }): ReactElement {
  const { status, copy } = useCopyConfirmation();
  const { icon, label } = COPY[status];

  return <Button size="sm" iconOnly icon={icon} aria-label={label} onClick={() => copy(value)} />;
}

function ToastCards(): ReactElement[] {
  return Toast.useToastManager<ToastData>().toasts.map((item, index) => {
    const copy = item.type === "error" ? copyText(item.title, item.description) : undefined;
    const oneRow = item.description === undefined;
    const action = <Toast.Action {...buttonStyle("outline", "sm", {})} />;
    const count = item.data?.count ?? 1;
    return (
      <Toast.Root
        key={item.id}
        toast={item}
        swipeDirection={["down", "right"]}
        data-slot="toast"
        {...props(
          floatingSurfaceStyles.material,
          styles.root,
          styles.placed,
          index > 0 && styles.behind,
          count > 1 && styles.bump(count % 2 === 1),
          styles.bridge,
          hairline.floatingRing,
        )}
      >
        <Toast.Content {...props(styles.content)}>
          <div {...props(styles.message)}>
            <ToastGlyph type={item.type} />
            <div data-nyte-scrollport="" {...props(styles.words)}>
              <div {...props(text.base)}>
                <Toast.Title {...props(text.base, styles.title)} />
                {count > 1 && <span {...props(text.xs, styles.count)}>×{count}</span>}
              </div>
              <Toast.Description {...props(text.sm, styles.description)} />
            </div>
          </div>
          <div {...props(styles.controls, !oneRow && styles.cornerControls)}>
            {oneRow && action}
            <div {...props(styles.tools)}>
              {copy !== undefined && <CopyButton value={copy} />}
              <Toast.Close
                render={
                  <Button size="sm" iconOnly icon="close" aria-label="Dismiss notification" />
                }
              />
            </div>
            {!oneRow && action}
          </div>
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
    onClose: () => leaveFront(id, options.onClose),
  };
}

function leaveFront(id: string, onClose: (() => void) | undefined): void {
  front = front.filter((item) => item !== id);

  if (!resurfacing) onClose?.();
}

let promises = 0;

function promise<Value, Data extends ToastData = ToastData>(
  value: Promise<Value>,
  { loading, success, error }: ToastManagerPromiseOptions<Value, Data>,
): Promise<Value> {
  const id = (typeof loading === "string" ? undefined : loading.id) ?? `promise:${++promises}`;
  const leaving = (said: string | ToastManagerUpdateOptions<Data>) => {
    const options: ToastManagerUpdateOptions<Data> =
      typeof said === "string" ? { description: said } : said;

    return { ...options, onClose: () => leaveFront(id, options.onClose) };
  };

  front = [id, ...front.filter((item) => item !== id)];

  return manager.promise<Value, Data>(value, {
    loading: { ...leaving(loading), id },
    success: (result) => leaving(typeof success === "function" ? success(result) : success),
    error: (cause) => leaving(typeof error === "function" ? error(cause) : error),
  });
}

/** A `warning` or `error` stays until it is dismissed unless its `timeout` says otherwise. */
export const toast: ToastManager<ToastData> = { ...manager, add, promise };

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

/** Only the first stack mounted shows toasts. */
export function ToastStack(): ReactElement | null {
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
      <DefaultControlSize>
        <Toast.Viewport data-slot="toast-viewport" {...props(styles.viewport, styles.placed)}>
          <ToastCards />
        </Toast.Viewport>
      </DefaultControlSize>
    </Toast.Portal>
  );
}
