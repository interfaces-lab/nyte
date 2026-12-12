import { create, props } from "@stylexjs/stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Loader } from "@nyte-ai/ui/loader";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, glyph, media, radius, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { IdChat } from "@nyte-ai/sdk/server";
import { fileActions } from "../editor/file-store.ts";
import { useSideChatMark } from "../side-chat/side-chats.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import { TerminalCloseDialog } from "../terminal/terminal-close-dialog.tsx";
import { terminalActions, terminalLabel, useTerminalRuntime } from "../terminal/terminal-store.ts";
import type { ProgramRecord } from "../terminal/terminal-program-status.ts";
import { closeTab } from "./close-tab.ts";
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
    maxWidth: tabSize.width,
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
  agentTerminal: {
    color: {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
      ":focus-within": role.contentPrimary,
    },
  },
  label: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  rename: { width: tabSize.width, minWidth: tabSize.minWidth, flexShrink: 1 },
  tabIcon: { display: "inline-flex" },
  running: {
    display: "inline-flex",
    width: glyph.md,
    height: glyph.md,
    flexShrink: 0,
  },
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

const PROGRAM_URGENCY = ["blocked", "error", "working", "done"] as const;

const PROGRAM_LABELS = {
  working: "Working",
  done: "Done",
  blocked: "Needs attention",
  error: "Failed",
  permission: "Needs approval",
  question: "Needs an answer",
  auth: "Sign in required",
} as const;

function describeProgram(program: ProgramRecord): string {
  const label = PROGRAM_LABELS[program.kind ?? program.state];
  const progress = program.progress === undefined ? "" : ` ${String(program.progress)}%`;

  return [program.title ?? program.id, label + progress, program.msg]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");
}

const PROGRAM_MARKS = {
  working: <TaskMark state="working" job />,
  blocked: <TaskMark state="waiting" />,
  done: <TaskMark state="done" unread />,
  error: <TaskMark state="failed" />,
} satisfies Record<ProgramRecord["state"], ReactElement>;

function SideChatMark({ parent }: { readonly parent: IdChat }): ReactElement | null {
  const mark = useSideChatMark(parent);

  if (mark.working) return <TaskMark state="working" />;

  return mark.unread ? <TaskMark state="done" unread /> : null;
}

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
 * desktop has: the Editor, Changes and terminals, and a + menu that opens them. Closing the
 * Editor closes its files, asking first for one with unsaved changes; closing a shell that is
 * running a program asks first too.
 */
export function WorkbenchTabStrip({
  viewKey,
  chat,
}: {
  readonly viewKey: WorkbenchViewKey;
  /** The chat on screen, whose side chat the Side Chat tab marks. */
  readonly chat?: IdChat;
}): ReactElement {
  const view = useWorkbenchViewState(viewKey);
  const terminals = useTerminalRuntime();
  const stripRef = useRef<HTMLDivElement>(null);
  const terminalCloseRef = useRef<HTMLButtonElement>(null);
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
      void closeTab(viewKey, tab.id).then((outcome) => {
        if (outcome.kind === "closed") focusSelectedTab();
      });

      return;
    }

    let closed = true;

    for (const entry of workbench.getView(viewKey).tabs) {
      if (entry.kind === "editor") workbench.dispatch(viewKey, { kind: "close", id: entry.id });

      if (entry.kind === "file" && !fileActions.close(viewKey, entry.id)) closed = false;
    }

    if (closed) focusSelectedTab();
  };

  const [renaming, setRenaming] = useState<{ readonly id: string; readonly draft: string }>();
  const editing = useRef<string>(undefined);

  const endRename = (): void => {
    editing.current = undefined;
    setRenaming(undefined);
  };

  return (
    <div ref={stripRef} data-nyte-workbench="" {...props(styles.root)}>
      <Tabs.Root value={activeValue} xstyle={styles.tabs} onValueChange={activateTab}>
        <Tabs.List aria-label="Workbench tabs" xstyle={styles.list}>
          {tabs.map((tab) => {
            const selected = activeValue === tab.id;
            const terminal = tab.kind === "terminal" ? terminals.get(tab.id) : undefined;
            const label = terminal === undefined ? workbenchTabLabel(tab) : terminalLabel(terminal);
            const fresh = tab.kind === "terminal" || tab.kind === "browser" ? tab.kind : undefined;

            if (renaming?.id === tab.id && terminal !== undefined) {
              const commit = (): void => {
                if (editing.current !== tab.id) return;
                const title = renaming.draft.trim();

                endRename();
                if (title === label) return;
                void terminalActions.rename(tab.id, title);
              };

              return (
                <div key={tab.id} {...props(styles.slot, selected && styles.kept)}>
                  <Input
                    aria-label={`Rename ${label}`}
                    autoFocus
                    focusRing={false}
                    size="sm"
                    xstyle={styles.rename}
                    value={renaming.draft}
                    onFocus={(event) => event.currentTarget.select()}
                    onValueChange={(draft) => setRenaming({ id: tab.id, draft })}
                    onBlur={commit}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commit();
                      if (event.key === "Escape") endRename();
                    }}
                  />
                </div>
              );
            }

            const program = PROGRAM_URGENCY.map((state) =>
              terminal?.program.findLast((record) => record.state === state),
            ).find((record) => record !== undefined);

            const agentTerminal = tab.kind === "terminal" && tab.owner === "job";

            const running =
              program === undefined &&
              terminal?.kind === "job" &&
              terminal.state.kind === "running";

            const trigger = (
              <div
                role="presentation"
                {...props(
                  agentTerminal && surfaceTheme.purple,
                  styles.item,
                  agentTerminal && styles.agentTerminal,
                  selected && [stripStyles.tabActive, hairline.ring],
                )}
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
                  title={
                    terminal === undefined
                      ? undefined
                      : [
                          agentTerminal ? `${label} · Agent command · read-only` : terminal.cwd,
                          program === undefined ? undefined : describeProgram(program),
                        ]
                          .filter((part) => part !== undefined && part !== "")
                          .join("\n")
                  }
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
                    {running && (
                      <span aria-label="Running" {...props(styles.running)}>
                        <Loader />
                      </span>
                    )}
                    {program !== undefined && PROGRAM_MARKS[program.state]}
                    {tab.kind === "side" && chat !== undefined && (
                      <SideChatMark key={chat} parent={chat} />
                    )}
                  </span>
                </Tabs.Tab>
                <span {...props(styles.close)}>
                  <Button
                    size="2xs"
                    variant="ghost"
                    iconOnly
                    icon="x"
                    aria-label={`Close ${label} tab`}
                    ref={selected && tab.kind === "terminal" ? terminalCloseRef : undefined}
                    tabIndex={selected ? 0 : -1}
                    onClick={(event) => {
                      if (tab.kind === "terminal") terminalCloseRef.current = event.currentTarget;

                      close(tab);
                    }}
                  />
                </span>
              </div>
            );

            return (
              <div key={tab.id} {...props(styles.slot, selected && styles.kept)}>
                <ContextMenu>
                  <ContextMenuTrigger render={trigger} />
                  <ContextMenuContent aria-label={`${label} actions`}>
                    {fresh !== undefined && (
                      <ContextMenuItem
                        icon={WORKBENCH_KINDS[fresh].icon}
                        onClick={() => launch(viewKey, fresh)}
                      >
                        {`New ${WORKBENCH_KINDS[fresh].label}`}
                      </ContextMenuItem>
                    )}
                    {terminal !== undefined && (
                      <ContextMenuItem
                        icon="pencil"
                        onClick={() => {
                          editing.current = tab.id;
                          setRenaming({ id: tab.id, draft: label });
                        }}
                      >
                        Rename Tab…
                      </ContextMenuItem>
                    )}
                    {(fresh !== undefined || terminal !== undefined) && <ContextMenuSeparator />}
                    <ContextMenuItem icon="x" onClick={() => close(tab)}>
                      Close Tab
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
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
      <TerminalCloseDialog
        viewKey={viewKey}
        finalFocus={terminalCloseRef}
        onClosed={focusSelectedTab}
      />
    </div>
  );
}
