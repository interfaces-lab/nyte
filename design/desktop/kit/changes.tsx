// The Changes panel, ported from Paper: the commit box from "Changes v1" and the scope menu from "Scope menu v2".
// The app's diff draws in a shadow root and its panel reads git live, so the rows are set here.
import { Button, SplitButton } from "@nyte-ai/ui/button";
import { Checkbox } from "@nyte-ai/ui/checkbox";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon, PanelToggleIcon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuContent,
  MenuFilterProvider,
  MenuInput,
  MenuList,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent, surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Toggle } from "@nyte-ai/ui/toggle";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { ChangeStats } from "../../../apps/desktop/src/renderer/shared/change-stats.tsx";
import { workbenchStyles } from "../../../apps/desktop/src/renderer/workbench/workbench.stylex.ts";
import { BRANCH } from "./fixtures.ts";

export type ChangesState = "ready" | "empty" | "checks" | "merged";

const noop = (): void => undefined;

const styles = create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: "hidden",
    color: role.contentPrimary,
  },
  alone: { height: "100%", backgroundColor: role.surfaceMaterial },
  grow: { flex: 1, minWidth: 0 },
  secondary: { color: role.contentSecondary },
  tertiary: { color: role.contentTertiary },
  tinted: { color: role.contentAccent },
  medium: { fontWeight: type.weightMedium },
  mono: { fontFamily: type.fontMono },
  fixed: { flexShrink: 0 },
  head: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    gap: 10,
    padding: space.s3,
  },
  branch: { display: "flex", alignItems: "center", gap: space.s2, height: 20 },
  title: { display: "flex", alignItems: "center", gap: space.s2, height: 24 },
  meta: { display: "flex", alignItems: "center", gap: space.s1_5, paddingInlineStart: 22 },
  box: {
    display: "flex",
    flexDirection: "column",
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
  },
  message: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    paddingBlock: "10px 8px",
    paddingInline: space.s3,
    textWrap: "pretty",
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    paddingBlockEnd: space.s2,
    paddingInline: space.s2,
  },
  footer: { paddingBlockStart: space.s2, paddingInlineStart: space.s3 },
  summary: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    paddingBlock: 10,
    paddingInline: space.s3,
  },
  line: { display: "flex", alignItems: "center", gap: space.s2 },
  bar: { display: "flex", gap: space.s0_5, height: 4 },
  share: { borderRadius: 2 },
  shareTinted: { backgroundColor: role.contentAccent },
  shareQuiet: { backgroundColor: role.fillSecondary },
  checks: { display: "flex", flexDirection: "column", padding: space.s1 },
  check: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    height: 28,
    paddingInline: space.s2,
  },
  file: {
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
    gap: space.s2,
    height: 40,
    paddingInline: `${space.s3} ${space.s2}`,
  },
  landed: { height: 36 },
  slot: { display: "inline-flex", justifyContent: "center", flexShrink: 0, width: 16 },
  path: { display: "flex", flex: 1, minWidth: 0 },
  hunk: { paddingBlockEnd: space.s2 },
  unchanged: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: 44,
    color: role.contentSecondary,
    backgroundColor: role.bgMutedTranslucent,
  },
  code: {
    display: "flex",
    height: 20,
    overflow: "hidden",
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: "20px",
    whiteSpace: "pre",
  },
  number: { flexShrink: 0, width: 36, textAlign: "end" },
  sign: { flexShrink: 0, width: 24, textAlign: "center" },
  added: { backgroundColor: "rgba(46, 160, 67, 0.13)" },
  removed: { backgroundColor: "rgba(219, 74, 64, 0.12)" },
  scopeMenu: { width: 420, maxWidth: "calc(100vw - 16px)" },
  search: { display: "flex", alignItems: "center", gap: space.s1_5, paddingInline: space.s1 },
  group: {
    display: "flex",
    justifyContent: "space-between",
    paddingBlock: space.s1,
    paddingInline: space.s1,
  },
  commits: { position: "relative", height: 224, overflow: "hidden" },
  commit: { display: "flex", gap: space.s2, minWidth: 0 },
  hash: { flexShrink: 0, width: 56, fontFamily: type.fontMono, fontSize: type.fontSm },
  fade: {
    position: "absolute",
    insetInline: 0,
    insetBlockEnd: 0,
    height: 36,
    backgroundImage: `linear-gradient(to bottom, transparent, ${role.popupMaterial})`,
  },
});

const COMMITS = [
  ["2ccd5c0", "desktop: the workbench opens on the side facing the sidebar", "12m"],
  ["bd13287", "desktop: the pane under the traffic lights clears them", "40m"],
  ["f0ccd79", "desktop: the sidebar toggle follows its edge", "1h"],
  ["79a44e9", "desktop: chats of the open folder become tabs in the bar", "2h"],
  ["336f5f2", "desktop: hiding works the same on all four edges", "3h"],
  ["69479a0", "ui: PanelToggleIcon draws the bottom pane", "5h"],
  ["8b577c3", "ui: drop a one-use theme helper", "1d"],
  ["b2a2de2", "desktop: Settings gets a Position row", "1d"],
] as const;

const FILES = [
  { dir: "apps/desktop/src/renderer/shell/", name: "layout.tsx", added: 64, removed: 21 },
  { dir: "apps/desktop/src/renderer/chrome/", name: "titlebar.tsx", added: 38, removed: 12 },
  {
    dir: "apps/desktop/src/renderer/workbench/",
    name: "workbench-stage.tsx",
    added: 17,
    removed: 4,
  },
] as const;

const HUNK = [
  ["81", " ", "return ("],
  ["82", " ", "  <WindowShell"],
  ["83", "-", "    xstyle={styles.shell}"],
  ["83", "+", "    xstyle={[styles.shell, edge[placement]]}"],
  ["84", " ", "  >"],
  ["85", "+", "    <Navigation placement={placement} />"],
  ["86", " ", "    <main {...props(styles.main)}>"],
  ["87", " ", "      {children}"],
] as const;

const FAILING = [
  ["test", "desktop · macos-latest", "3 tests · 2m 14s"],
  ["typecheck", "@nyte-ai/desktop", "1 error · 48s"],
  ["lint", "oxlint --type-check", "2 errors · 31s"],
] as const;

function ScopeMenu({
  committed,
  open,
}: {
  readonly committed: boolean;
  readonly open: boolean;
}): ReactElement {
  const icon: IconName = committed ? "git-branch" : "file";

  return (
    <MenuFilterProvider>
      <Menu open={open} modal={false}>
        <MenuTrigger
          render={
            <Button size="sm" icon={icon}>
              {committed ? "Branch" : "Uncommitted"}
              <span {...props(text.sm, styles.tertiary)}>3 files</span>
              <ChangeStats added={119} removed={37} />
              <Icon name="chevron-down" size="2xs" />
            </Button>
          }
        />
        <MenuContent alignOffset={-4} data-kit-menu="scope" xstyle={styles.scopeMenu}>
          <div {...props(styles.search)}>
            <Icon name="search" size="sm" />
            <MenuInput placeholder="Search commits" aria-label="Search commits" />
          </div>
          <MenuSeparator />
          <MenuList>
            <MenuRadioGroup value={committed ? "chat" : "uncommitted"}>
              <MenuRadioItem value="uncommitted" icon="file" meta="3 files">
                Uncommitted
              </MenuRadioItem>
              <MenuRadioItem value="staged" icon="file" meta="0 files">
                Staged
              </MenuRadioItem>
              <MenuRadioItem value="unstaged" icon="file" meta="3 files">
                Unstaged
              </MenuRadioItem>
              <MenuSeparator />
              <MenuRadioItem
                value="chat"
                icon="git-branch"
                meta={<ChangeStats added={119} removed={37} />}
              >
                This Chat
              </MenuRadioItem>
              <MenuRadioItem
                value="latest"
                icon="git-branch"
                meta={<ChangeStats added={17} removed={4} />}
              >
                Latest
              </MenuRadioItem>
              <MenuSeparator />
              <div {...props(text.sm, styles.group)}>
                <span {...props(styles.medium, styles.secondary)}>Commits</span>
                <span {...props(styles.tertiary)}>{BRANCH}</span>
              </div>
              <div {...props(styles.commits)}>
                {COMMITS.map(([hash, subject, age]) => (
                  <MenuRadioItem key={hash} value={hash} layout="plain" meta={age}>
                    <span {...props(styles.commit)}>
                      <span {...props(styles.hash, styles.tertiary)}>{hash}</span>
                      <span {...props(truncate, styles.grow)}>{subject}</span>
                    </span>
                  </MenuRadioItem>
                ))}
                <span aria-hidden {...props(styles.fade)} />
              </div>
            </MenuRadioGroup>
          </MenuList>
        </MenuContent>
      </Menu>
    </MenuFilterProvider>
  );
}

function CommitBox({ empty }: { readonly empty: boolean }): ReactElement {
  return (
    <>
      <div {...props(text.sm, styles.branch)}>
        <Icon name="git-branch" size="sm" />
        <span {...props(styles.mono)}>{BRANCH}</span>
        <span {...props(styles.tertiary)}>into</span>
        <span {...props(styles.mono, styles.secondary)}>main</span>
        <span {...props(styles.grow)} />
        <span {...props(styles.tertiary)}>Not pushed yet</span>
      </div>
      <div {...props(styles.box, hairline.ring)}>
        <div {...props(text.base, styles.message)}>
          {empty ? (
            <span {...props(styles.tertiary)}>Describe this commit</span>
          ) : (
            <>
              <span {...props(styles.medium)}>Let the sidebar sit on any edge</span>
              <span {...props(styles.secondary)}>
                The workbench opens on the side facing it, and the pane under the traffic lights
                clears them.
              </span>
            </>
          )}
        </div>
        <div {...props(styles.actions)}>
          <Button size="sm" icon="sparkle" onClick={noop}>
            {empty ? "Write from Diff" : "Rewrite from Diff"}
          </Button>
          <span {...props(styles.grow)} />
          {!empty && <span {...props(text.sm, styles.tertiary)}>⌘↵</span>}
          <SplitButton.Root style={{ flexShrink: 0 }}>
            <SplitButton.Main size="sm" variant="solid" disabled={empty} onClick={noop}>
              Commit and Push
            </SplitButton.Main>
            <SplitButton.MenuTrigger
              size="sm"
              variant="solid"
              aria-label="More commit actions"
              onClick={noop}
            />
          </SplitButton.Root>
        </div>
      </div>
    </>
  );
}

function PullRequest({ merged }: { readonly merged: boolean }): ReactElement {
  const tone = merged ? surfaceTheme.purple : intent.success;

  return (
    <div>
      <div {...props(text.base, styles.title)}>
        <span {...props(tone, styles.tinted, styles.slot)}>
          <Icon name={merged ? "merged" : "pull-request"} size="sm" />
        </span>
        <span {...props(truncate, styles.medium)}>Let the sidebar sit on any edge</span>
        <span {...props(text.sm, styles.mono, styles.tertiary)}>#91</span>
        <span {...props(styles.grow)} />
        <Button size="sm" iconOnly icon="github" aria-label="Open on GitHub" onClick={noop} />
      </div>
      <div {...props(text.sm, styles.meta)}>
        <span {...props(tone, styles.tinted)}>{merged ? "Merged" : "Open"}</span>
        <span {...props(styles.tertiary)}>·</span>
        <span {...props(styles.fixed, styles.mono, styles.secondary)}>{`${BRANCH} → main`}</span>
        <span {...props(styles.tertiary)}>·</span>
        <span {...props(truncate, styles.tertiary)}>
          {merged ? "by you, 2h ago" : "Waiting on Maya’s review"}
        </span>
      </div>
    </div>
  );
}

/** A part of the 13 checks. */
const share = (count: number): string => `${String((count / 13) * 100)}%`;

function Checks(): ReactElement {
  return (
    <div {...props(styles.box, hairline.ring)}>
      <div {...props(styles.summary, hairline.blockEnd)}>
        <div {...props(text.base, styles.line)}>
          <span {...props(intent.danger, styles.tinted, styles.slot)}>
            <Icon name="circle-x" size="sm" />
          </span>
          <span {...props(styles.medium)}>6 checks failing</span>
          <span {...props(styles.grow)} />
          <span {...props(text.sm, styles.tertiary)}>2 passed · 5 skipped</span>
        </div>
        <div aria-hidden {...props(styles.bar)}>
          <span
            {...props(intent.danger, styles.share, styles.shareTinted)}
            style={{ width: share(6) }}
          />
          <span
            {...props(intent.success, styles.share, styles.shareTinted)}
            style={{ width: share(2) }}
          />
          <span {...props(styles.share, styles.shareQuiet)} style={{ width: share(5) }} />
        </div>
      </div>
      <div {...props(text.base, styles.checks, hairline.blockEnd)}>
        {FAILING.map(([name, where, cost]) => (
          <div key={name} {...props(styles.check)}>
            <span {...props(intent.danger, styles.tinted, styles.slot)}>
              <Icon name="x" size="xs" />
            </span>
            <span>{name}</span>
            <span {...props(truncate, styles.tertiary)}>{where}</span>
            <span {...props(styles.grow)} />
            <span {...props(text.sm, styles.fixed, styles.tertiary)}>{cost}</span>
          </div>
        ))}
        <div {...props(styles.check)}>
          <span {...props(styles.slot)} />
          <span {...props(text.sm, styles.secondary)}>3 more failing</span>
          <Icon name="chevron-down" size="2xs" />
        </div>
      </div>
      <div {...props(styles.actions, styles.footer)}>
        <span {...props(text.sm, truncate, styles.grow, styles.tertiary)}>
          Logs go with the request
        </span>
        <Button size="sm" variant="outline" onClick={noop}>
          Re-run Failed
        </Button>
        <Button size="sm" variant="solid" icon="sparkle" onClick={noop}>
          Ask Agent to Fix 6
        </Button>
      </div>
    </div>
  );
}

function AfterMerge(): ReactElement {
  return (
    <div {...props(styles.box, hairline.ring)}>
      <div {...props(text.base, styles.file, styles.landed, hairline.blockEnd)}>
        <span {...props(styles.slot, styles.secondary)}>
          <Icon name="x" size="xs" />
        </span>
        <span {...props(styles.secondary)}>Merged with 6 checks failing</span>
        <span {...props(styles.grow)} />
        <Button size="sm" onClick={noop}>
          Show
          <Icon name="chevron-down" size="2xs" />
        </Button>
      </div>
      <div {...props(styles.actions, styles.footer)}>
        <span {...props(text.sm, truncate, styles.grow, styles.tertiary)}>
          Everything on this branch is in main
        </span>
        <Button size="sm" variant="outline" onClick={noop}>
          Delete Branch
        </Button>
        <Button size="sm" variant="solid" onClick={noop}>
          Switch to main and Pull
        </Button>
      </div>
    </div>
  );
}

function FileHeader({
  file,
  open,
  viewed,
}: {
  readonly file: (typeof FILES)[number];
  readonly open: boolean;
  readonly viewed: boolean;
}): ReactElement {
  return (
    <div {...props(text.base, styles.file, hairline.blockEnd)}>
      <span {...props(styles.slot)}>
        {open ? <FileTypeIcon path={file.name} /> : <Icon name="chevron-right" size="2xs" />}
      </span>
      <span {...props(styles.path)}>
        <span data-kit-dir="" {...props(truncate, styles.tertiary)}>
          {file.dir}
        </span>
        <span {...props(styles.fixed)}>{file.name}</span>
      </span>
      <ChangeStats added={file.added} removed={file.removed} />
      <Checkbox checked={viewed} aria-label={`Viewed ${file.name}`} />
    </div>
  );
}

/** What a diff row's number and sign wear. Unchanged rows stay grey. */
function rowTone(sign: string) {
  if (sign === "+") return [intent.success, styles.tinted];
  if (sign === "-") return [intent.danger, styles.tinted];
  return styles.tertiary;
}

function Hunk(): ReactElement {
  return (
    <div {...props(styles.hunk, hairline.blockEnd)}>
      <div {...props(text.sm, styles.unchanged)}>80 unchanged lines</div>
      {HUNK.map(([at, sign, code], index) => (
        <div
          key={String(index)}
          {...props(styles.code, sign === "+" && styles.added, sign === "-" && styles.removed)}
        >
          <span {...props(styles.number, rowTone(sign))}>{at}</span>
          <span {...props(styles.sign, rowTone(sign))}>{sign === "-" ? "−" : sign}</span>
          <span>{code}</span>
        </div>
      ))}
    </div>
  );
}

const HEADS: Readonly<Record<ChangesState, () => ReactNode>> = {
  ready: () => <CommitBox empty={false} />,
  empty: () => <CommitBox empty />,
  checks: () => (
    <>
      <PullRequest merged={false} />
      <Checks />
    </>
  ),
  merged: () => (
    <>
      <PullRequest merged />
      <AfterMerge />
    </>
  ),
};

export function Changes({
  state = "ready",
  scopeMenu = false,
  alone = false,
}: {
  readonly state?: ChangesState;
  readonly scopeMenu?: boolean;
  readonly alone?: boolean;
}): ReactElement {
  return (
    <TooltipProvider>
      <div data-kit-changes="" {...props(styles.panel, alone && styles.alone)}>
        <div {...props(workbenchStyles.toolbar, hairline.blockEnd)}>
          <ScopeMenu committed={state === "checks" || state === "merged"} open={scopeMenu} />
          <span {...props(styles.grow)} />
          <Button size="sm" iconOnly icon="refresh" aria-label="Refresh changes" onClick={noop} />
          <Button
            size="sm"
            iconOnly
            icon="more-horizontal"
            aria-label="More changes options"
            onClick={noop}
          />
          <Toggle
            size="sm"
            iconOnly
            indicator="glyph"
            aria-label="Show file tree"
            pressed={false}
            onPressedChange={noop}
          >
            <PanelToggleIcon side="right" visible={false} size="sm" />
          </Toggle>
        </div>
        <div {...props(styles.head, hairline.blockEnd)}>{HEADS[state]()}</div>
        {FILES.map((file, index) => (
          <div key={file.name}>
            <FileHeader file={file} open={index === 0} viewed={index === 1} />
            {index === 0 && <Hunk />}
          </div>
        ))}
      </div>
    </TooltipProvider>
  );
}
