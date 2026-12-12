import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, keyframes, props } from "@stylexjs/stylex";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import type {
  BrowserBridge,
  BrowserDesignChange,
  BrowserNavigationAction,
} from "../../shared/browser-contract.ts";
import { NO_DESIGN } from "../../shared/browser-contract.ts";
import { repeatsWhenHeld, resolveBrowserShortcut } from "../../shared/browser-shortcuts.ts";
import type { BrowserShortcut } from "../../shared/browser-shortcuts.ts";
import { Icon } from "@nyte-ai/ui/icon";
import { Button, ButtonLink } from "@nyte-ai/ui/button";
import { Toggle } from "@nyte-ai/ui/toggle";
import { workbenchStyles } from "../workbench/workbench.stylex.ts";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openExternal } from "../lib/open-external.ts";
import { parseWebUrl } from "./browser-address.ts";
import { AddressField } from "./browser-address-field.tsx";
import type { AddressFieldHandle } from "./browser-address-field.tsx";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { browserBridge as findBrowserBridge } from "./browser-bridge.ts";
import { useAgentDriving } from "./browser-agents.ts";
import { focusGuest, placeGuest } from "./browser-guests.tsx";
import {
  applyBrowserEvent,
  claimBrowserSurface,
  errorMessage,
  forgetBrowserSurface,
  onBrowserKey,
  onBrowserPick,
  useBrowserSurface,
} from "./browser-surfaces.ts";
import { DesignBar } from "./browser-design-bar.tsx";
import { addPickToChat } from "./browser-pick.ts";

const pageLoading = keyframes({
  from: { transform: "translateX(-100%)" },
  to: { transform: "translateX(340%)" },
});

const styles = create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  toolbar: { position: "relative", gap: space.s2 },
  progress: {
    position: "absolute",
    insetInline: 0,
    insetBlockEnd: 0,
    height: space.s0_5,
    overflow: "clip",
    pointerEvents: "none",
  },
  progressBar: {
    width: { default: "30%", "@media (prefers-reduced-motion: reduce)": "100%" },
    height: "100%",
    backgroundColor: role.bgInteractiveStrong,
    animationName: { default: pageLoading, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "1.2s",
    animationTimingFunction: motion.easeOut,
    animationIterationCount: "infinite",
  },
  addressIcon: { display: "inline-flex", flexShrink: 0, color: role.contentSecondary },
  blockedIcon: { display: "inline-flex", flexShrink: 0, color: role.contentTertiary },
  slot: {
    position: "relative",
    display: "flex",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    alignItems: "center",
    justifyContent: "center",
    padding: space.s6,
  },
  body: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  message: {
    display: "flex",
    maxWidth: 360,
    flexDirection: "column",
    gap: space.s2,
    textAlign: "center",
  },
  messageTitle: {
    color: role.contentPrimary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    fontWeight: type.weightSemibold,
  },
  messageDetail: {
    color: role.contentSecondary,
  },
  notice: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    flexShrink: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s2_5,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: role.strokeQuaternary,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  noticeText: { flex: 1, minWidth: 0 },
  agentBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
    paddingInline: space.s1_5,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
});

interface SurfaceHold {
  opened: boolean;
  url: string | undefined;
  released: boolean;
}

const NO_HISTORY: readonly [] = [];

function browserBridge(): BrowserBridge {
  const browser = findBrowserBridge();

  if (browser === undefined) throw new Error("This host does not provide browser tabs");

  return browser;
}

function releaseSurface(surface: string): void {
  forgetBrowserSurface(surface);
  void browserBridge()
    .close({ surface })
    .catch(() => undefined);
}

interface PagePlacement {
  readonly focus: () => void;
  readonly cancelFocus: () => void;
}

function usePagePlacement(
  slot: RefObject<HTMLDivElement | null>,
  surface: string,
  visible: boolean,
): PagePlacement {
  const pageFocus = useRef(false);
  const placeRef = useRef<() => void>(() => undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the page's guest on the slot, measured before paint
  useLayoutEffect(() => {
    const element = slot.current;

    if (element === null) return;
    let frame: number | undefined;

    const measure = (): void => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      const rect = element.getBoundingClientRect();
      const shown = visible && rect.width > 0 && rect.height > 0;

      placeGuest(
        surface,
        shown
          ? {
              rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
              scale: 1,
              clip: null,
              interactive: true,
            }
          : null,
      );

      if (!shown || !pageFocus.current) return;
      pageFocus.current = false;
      focusGuest(surface);
    };

    const schedule = (): void => {
      if (frame === undefined) frame = requestAnimationFrame(measure);
    };

    const scrolled = (event: Event): void => {
      if (event.target instanceof Node && event.target.contains(element)) schedule();
    };

    const observer = new ResizeObserver(measure);

    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      observer.observe(node);
    }

    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    placeRef.current = schedule;
    measure();

    return () => {
      placeRef.current = () => undefined;
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", scrolled, { capture: true });

      if (frame !== undefined) cancelAnimationFrame(frame);
      placeGuest(surface, null);
    };
  }, [slot, surface, visible]);

  return {
    focus: () => {
      pageFocus.current = true;
      placeRef.current();
    },
    cancelFocus: () => {
      pageFocus.current = false;
    },
  };
}

const PERMISSION_NAMES = new Map([
  ["media", "Camera and microphone"],
  ["notifications", "Notifications"],
  ["geolocation", "Location"],
  ["midi", "MIDI"],
  ["midiSysex", "MIDI"],
  ["pointerLock", "Pointer lock"],
  ["openExternal", "Opening other apps"],
  ["display-capture", "Screen capture"],
  ["clipboard-read", "Clipboard reading"],
  ["idle-detection", "Idle detection"],
]);

function blockedPermissionsLabel(permissions: readonly string[]): string {
  const names = [...new Set(permissions.map((name) => PERMISSION_NAMES.get(name) ?? name))];

  return `Blocked by Nyte: ${names.join(", ")}`;
}

function FocusAddressNextFrame({
  address,
}: {
  readonly address: RefObject<AddressFieldHandle | null>;
}): null {
  useMountEffect(() => {
    const frame = requestAnimationFrame(() => address.current?.focus());

    return () => cancelAnimationFrame(frame);
  });

  return null;
}

interface BrowserPanelProps {
  readonly surface: string;
  readonly visible: boolean;
  readonly url: string;
  readonly onUrlChange: (url: string) => void;
}

/**
 * A Browser tab: the page in a `<webview>` guest placed over the slot, with the old toolbar. An
 * agent's page shows here too, marked while the agent is at work; clicking into it takes it over.
 */
export function BrowserPanel({
  surface,
  visible,
  url,
  onUrlChange,
}: BrowserPanelProps): ReactElement {
  const sectionRef = useRef<HTMLElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<AddressFieldHandle>(null);
  const { state } = useBrowserSurface(surface);
  const driving = useAgentDriving(surface);
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const stateUrl = state?.url;
  const blank = parseWebUrl(url) === undefined;
  const currentUrl = stateUrl ?? (blank ? "" : url);
  const hasPage = state !== undefined && state.url !== "";
  const design = state?.design ?? NO_DESIGN;
  const showSurface = visible && hasPage && state.error === undefined;

  const page = usePagePlacement(slotRef, surface, showSurface);

  const holdRef = useRef<SurfaceHold | undefined>(undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- holds the native surface for this surface and workspace
  useEffect(() => {
    const hold: SurfaceHold = { opened: false, url: undefined, released: false };
    holdRef.current = hold;

    return () => {
      hold.released = true;
      holdRef.current = undefined;
      releaseSurface(surface);
    };
  }, [surface]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- opens the requested URL when the native surface drifts from it
  useEffect(() => {
    const hold = holdRef.current;

    if (hold === undefined || parseWebUrl(url) === undefined) return;

    if (hold.opened && (url === stateUrl || url === hold.url)) {
      hold.url = url;

      return;
    }

    hold.opened = true;
    hold.url = url;
    let superseded = false;

    claimBrowserSurface(surface);
    void browserBridge()
      .open({ surface, url })
      .then(
        (openState) => {
          if (hold.released || superseded) return;
          applyBrowserEvent({ kind: "browser_changed", surface, state: openState });
        },
        (cause: unknown) => {
          if (hold.released || superseded) return;
          setFailure(errorMessage(cause));
        },
      );

    return () => {
      superseded = true;
    };
  }, [surface, url, stateUrl]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- clears native page focus when the panel hides or the surface changes
  useEffect(() => {
    if (!visible) return;

    return () => browserBridge().setFocus({ surface, focused: false });
  }, [surface, visible]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- key events forwarded from the native surface, resubscribed per surface
  useEffect(
    () =>
      onBrowserKey(surface, (key) => {
        sectionRef.current?.dispatchEvent(
          new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true }),
        );
      }),
    [surface],
  );

  // oxlint-disable-next-line nyte-code/no-direct-effect -- picks forwarded from the page's Design Mode, resubscribed per surface
  useEffect(
    () =>
      onBrowserPick(surface, (pick) => {
        void addPickToChat(pick).catch((cause: unknown) => setFailure(errorMessage(cause)));
      }),
    [surface],
  );

  const navigate = (action: BrowserNavigationAction): void => {
    void browserBridge()
      .navigate({ surface, action })
      .catch(() => undefined);
  };

  const focusControls = (): void => {
    page.cancelFocus();
    browserBridge().setFocus({ surface, focused: true });
  };

  const changeDesign = (change: BrowserDesignChange): void => {
    setFailure(undefined);
    void browserBridge()
      .design({ surface, change })
      .catch((cause: unknown) => setFailure(errorMessage(cause)));

    if (change.kind === "on") focusGuest(surface);
  };

  const runShortcut = (shortcut: BrowserShortcut): boolean => {
    switch (shortcut) {
      case "back":
      case "forward":
      case "reload":
      case "hard-reload":
      case "zoom-in":
      case "zoom-out":
      case "zoom-reset":
      case "toggle-devtools":
        navigate(shortcut);

        return true;
      case "focus-address":
        focusControls();
        addressRef.current?.focus();

        return true;
      case "find":
      case "find-next":
      case "find-previous":
      case "bookmark":
      case "history":
        return false;
      case "design-mode":
        if (!hasPage) return false;
        changeDesign({ kind: design.on ? "off" : "on" });

        return true;
      default: {
        const _exhaustive: never = shortcut;

        return _exhaustive;
      }
    }
  };

  const go = (target: string): void => {
    setFailure(undefined);
    page.focus();

    if (target === url) navigate("reload");
    else onUrlChange(target);
  };

  const steer = (action: BrowserNavigationAction): void => {
    page.focus();
    navigate(action);
  };

  const loading = state?.loading === true;
  const secure = state?.secure ?? "none";
  const agentActive = (state?.agentHolders ?? 0) > 0 && driving;

  return (
    <section
      ref={sectionRef}
      aria-label="Browser"
      {...props(styles.panel)}
      onFocus={focusControls}
      onBlur={(event) => {
        const next = event.relatedTarget;

        if (next instanceof Node && event.currentTarget.contains(next)) return;
        browserBridge().setFocus({ surface, focused: false });
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;

        const shortcut = resolveBrowserShortcut(
          event,
          getShellBridge().platform === "darwin",
          event.target === event.currentTarget ? "page" : "panel",
        );

        if (shortcut === undefined) return;

        if (event.repeat && !repeatsWhenHeld(shortcut)) {
          event.preventDefault();

          return;
        }

        if (!runShortcut(shortcut)) return;
        event.preventDefault();
      }}
    >
      {visible && blank && <FocusAddressNextFrame address={addressRef} />}
      <div {...props(workbenchStyles.toolbar, hairline.blockEnd, styles.toolbar)}>
        <Button
          iconOnly
          icon="arrow-left"
          aria-label="Go back"
          disabled={state?.canGoBack !== true}
          onClick={() => steer("back")}
        />
        <Button
          iconOnly
          icon="arrow-right"
          aria-label="Go forward"
          disabled={state?.canGoForward !== true}
          onClick={() => steer("forward")}
        />
        <Button
          iconOnly
          icon={loading ? "x" : "refresh"}
          aria-label={loading ? "Stop loading page" : "Reload page"}
          disabled={!hasPage}
          onClick={() => steer(loading ? "stop" : "reload")}
        />
        <AddressField
          ref={addressRef}
          currentUrl={currentUrl}
          draft={draft}
          onDraftChange={setDraft}
          history={NO_HISTORY}
          bookmarks={NO_HISTORY}
          onOpen={go}
          onForget={() => undefined}
          onDismiss={page.focus}
        >
          {secure === "https" && draft === undefined && (
            <span {...props(styles.addressIcon)} title="Secure connection">
              <Icon name="lock" size="xs" />
            </span>
          )}
          {hasPage && draft === undefined && state.deniedPermissions.length > 0 && (
            <span
              {...props(styles.blockedIcon)}
              role="img"
              aria-label={blockedPermissionsLabel(state.deniedPermissions)}
              title={blockedPermissionsLabel(state.deniedPermissions)}
            >
              <Icon name="circle-x" size="xs" />
            </span>
          )}
        </AddressField>
        {hasPage && (
          <Toggle
            iconOnly
            icon="bezier-pointer"
            aria-label="Design Mode"
            aria-keyshortcuts={
              getShellBridge().platform === "darwin" ? "Meta+Shift+L" : "Control+Shift+L"
            }
            pressed={design.on}
            onPressedChange={(on) => changeDesign({ kind: on ? "on" : "off" })}
          />
        )}
        {hasPage ? (
          <ButtonLink
            href={currentUrl}
            target="_blank"
            rel="noreferrer"
            iconOnly
            icon="globe"
            aria-label="Open in system browser"
            onClick={(event) => {
              event.preventDefault();
              openExternal(currentUrl);
            }}
          />
        ) : (
          <Button iconOnly icon="globe" aria-label="Open in system browser" disabled />
        )}
        {agentActive && (
          <span
            {...props(styles.agentBadge)}
            title="An agent is driving this page"
            aria-label="Agent active"
          >
            <Icon name="sparkle" size="xs" />
          </span>
        )}
        {loading && (
          <div role="progressbar" aria-label="Loading page" {...props(styles.progress)}>
            <div {...props(styles.progressBar)} />
          </div>
        )}
      </div>
      {hasPage && state.error === undefined && design.on && (
        <DesignBar views={design.views} onChange={changeDesign} onPointerDone={page.focus} />
      )}
      {failure !== undefined && (
        <div role="alert" {...props(styles.notice)}>
          <span {...props(truncate, styles.noticeText)}>{failure}</span>
          <Button
            iconOnly
            icon="x"
            aria-label="Dismiss browser error"
            onClick={() => setFailure(undefined)}
          />
        </div>
      )}
      <div {...props(styles.body)}>
        <div ref={slotRef} {...props(styles.slot)}>
          {!hasPage && failure === undefined && (
            <div {...props(styles.message)}>
              <span {...props(styles.messageTitle)}>Type an address or a search</span>
            </div>
          )}
          {state?.error !== undefined && (
            <div role="alert" {...props(styles.message)}>
              <span {...props(styles.messageTitle)}>This page did not load</span>
              <span {...props(text.sm, styles.messageDetail)}>
                {state.error.description} ({String(state.error.code)})
              </span>
              <Button variant="outline" onClick={() => navigate("reload")}>
                Try Again
              </Button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
