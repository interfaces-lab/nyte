import { create, props } from "@stylexjs/stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { useRef } from "react";
import type { ReactElement } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, media, radius, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { fileActions } from "../editor/file-store.ts";
import { tabStripStyles as stripStyles } from "../shell/tab-strip.stylex.ts";
import { tab as tabSize } from "../theme/schema.stylex.ts";
import { launch } from "./commands.ts";
import {
  activeEditorFile,
  EDITOR_SLOT,
  LAUNCH_KINDS,
  tabSlot,
  WORKBENCH_KINDS,
  workbenchTabLabel,
} from "./model.ts";
import type { WorkbenchStripTab, WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { useWorkbenchViewState, workbench } from "./store.ts";

const TAB_CONTENT_FADE =
  "linear-gradient(to right, black calc(100% - 36px), transparent calc(100% - 12px))";

const styles = create({
  root: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    flex: 1,
    minWidth: 0,
    WebkitAppRegion: "drag",
  },
  tabs: {
    display: "flex",
    minWidth: 0,
    overflowX: "clip",
    WebkitAppRegion: "no-drag",
  },
  list: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    minWidth: 0,
  },
  slot: { display: "flex" },
  kept: { flexShrink: 0 },
  item: {
    "--_tab-close-opacity": {
      default: "0",
      ":hover": { [media.hover]: "1" },
      ":has(:focus-visible)": "1",
      "@media (hover: none)": "1",
    },
    "--_tab-close-pointer-events": {
      default: "none",
      ":hover": { [media.hover]: "auto" },
      ":has(:focus-visible)": "auto",
      "@media (hover: none)": "auto",
    },
    "--_tab-content-mask": {
      default: "none",
      ":hover": { [media.hover]: TAB_CONTENT_FADE },
      ":has(:focus-visible)": TAB_CONTENT_FADE,
      "@media (hover: none)": TAB_CONTENT_FADE,
    },
    position: "relative",
    display: "flex",
    alignItems: "center",
    flexGrow: 1,
    minWidth: tabSize.minWidth,
    maxWidth: 200,
    height: control.heightSm,
    minHeight: target.min,
    borderRadius: radius.control,
    backgroundColor: {
      default: "transparent",
      ":hover": { [media.hover]: role.fillTertiary },
    },
    color: {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
    },
  },
  tab: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    height: "100%",
    paddingBlock: space.s0_5,
    paddingInlineStart: space.s1,
    paddingInlineEnd: space.s1_5,
    borderRadius: radius.control,
    fontFamily: type.fontSans,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    letterSpacing: type.letterBase,
    cursor: appearance.cursorInteractive,
    whiteSpace: "nowrap",
  },
  content: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    WebkitMaskImage: "var(--_tab-content-mask)",
    maskImage: "var(--_tab-content-mask)",
  },
  label: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  tabIcon: { display: "inline-flex" },
  close: {
    position: "absolute",
    insetBlock: 0,
    insetInlineEnd: space.s1,
    zIndex: 1,
    display: "flex",
    alignItems: "center",
    opacity: "var(--_tab-close-opacity)",
    pointerEvents: "var(--_tab-close-pointer-events)",
    transitionProperty: "opacity",
    transitionDuration: motion.durationFast,
    transitionTimingFunction: motion.easeOut,
  },
});

/** The strip's tabs: Changes as it is, and every file as one Editor tab that shows the file it showed last. */
export function workbenchStripTabs(view: WorkbenchViewState): readonly WorkbenchStripTab[] {
  const editor = view.tabs.find((tab) => tabSlot(tab) === EDITOR_SLOT);
  const target = activeEditorFile(view) ?? editor;

  return view.tabs.flatMap((tab): WorkbenchStripTab[] => {
    if (tab.kind !== "file" && tab.kind !== "editor") return [tab];

    if (tab !== editor || target === undefined) return [];

    return [{ kind: "editor", id: EDITOR_SLOT, target: target.id }];
  });
}

/**
 * The open workbench's tabs in the titlebar, the old `WorkbenchTabStrip` with the kinds the new
 * desktop has: the Editor and Changes, and a + menu that opens either. Closing the Editor closes
 * its files, asking first for one with unsaved changes.
 */
export function WorkbenchTabStrip({
  viewKey,
}: {
  readonly viewKey: WorkbenchViewKey;
}): ReactElement {
  const view = useWorkbenchViewState(viewKey);
  const stripRef = useRef<HTMLDivElement>(null);
  const tabs = workbenchStripTabs(view);
  const shown = view.tabs.find((tab) => tab.id === view.active);
  const activeValue = shown === undefined ? null : tabSlot(shown);

  const activateTab = (id: string): void => {
    const tab = tabs.find((entry) => entry.id === id);

    if (tab !== undefined) {
      workbench.dispatch(viewKey, {
        kind: "activate",
        id: tab.kind === "editor" ? tab.target : tab.id,
      });
    }
  };

  const focusSelectedTab = (): void => {
    requestAnimationFrame(() => {
      const selected = stripRef.current?.querySelector('[role="tab"][aria-selected="true"]');

      if (selected instanceof HTMLElement) selected.focus();
      else document.getElementById("workbench-toggle")?.focus();
    });
  };

  const close = (tab: WorkbenchStripTab): void => {
    if (tab.kind !== "editor") {
      workbench.dispatch(viewKey, { kind: "close", id: tab.id });
      focusSelectedTab();

      return;
    }

    let closed = true;

    for (const entry of workbench.getView(viewKey).tabs) {
      if (entry.kind === "editor") workbench.dispatch(viewKey, { kind: "close", id: entry.id });

      if (entry.kind === "file" && !fileActions.close(viewKey, entry.id)) closed = false;
    }

    if (closed) focusSelectedTab();
  };

  return (
    <div ref={stripRef} data-nyte-workbench="" {...props(styles.root)}>
      <Tabs.Root value={activeValue} xstyle={styles.tabs} onValueChange={activateTab}>
        <Tabs.List aria-label="Workbench tabs" xstyle={styles.list}>
          {tabs.map((tab) => {
            const selected = activeValue === tab.id;
            const label = workbenchTabLabel(tab);

            return (
              <div key={tab.id} {...props(styles.slot, selected && styles.kept)}>
                <div
                  role="presentation"
                  {...props(styles.item, selected && [stripStyles.tabActive, hairline.ring])}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      close(tab);
                    }
                  }}
                >
                  <Tabs.Tab
                    variant="bare"
                    id={`${viewKey}-tab-${tab.id}`}
                    value={tab.id}
                    aria-label={label}
                    aria-controls={`${viewKey}-panel-${tab.id}`}
                    xstyle={styles.tab}
                    onKeyDown={(event) => {
                      if (event.key !== "Delete") return;
                      event.preventDefault();
                      close(tab);
                    }}
                  >
                    <span {...props(styles.content)}>
                      <span {...props(styles.tabIcon)}>
                        <Icon name={WORKBENCH_KINDS[tab.kind].icon} size="md" />
                      </span>
                      <span {...props(styles.label)}>{label}</span>
                    </span>
                  </Tabs.Tab>
                  <span {...props(styles.close)}>
                    <Button
                      size="2xs"
                      variant="ghost"
                      iconOnly
                      icon="x"
                      aria-label={`Close ${label} tab`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => close(tab)}
                    />
                  </span>
                </div>
              </div>
            );
          })}
        </Tabs.List>
      </Tabs.Root>
      <span {...props(stripStyles.control)}>
        <Menu>
          <Tooltip>
            <TooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <Button iconOnly icon="plus" aria-label="New workbench tab" title={undefined} />
                  }
                />
              }
            />
            <TooltipContent>New Workbench Tab</TooltipContent>
          </Tooltip>
          <MenuContent>
            {LAUNCH_KINDS.map((kind) => (
              <MenuItem
                key={kind}
                icon={WORKBENCH_KINDS[kind].icon}
                onClick={() => launch(viewKey, kind)}
              >
                {WORKBENCH_KINDS[kind].label}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      </span>
    </div>
  );
}
