// Stand-ins for what Elyx can't run: a webview and a pty. The Changes panel is in changes.tsx.
// Only the panel bodies are drawn here. The strip, headers and groups around them are the app's.
import { Button } from "@nyte-ai/ui/button";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { CHANGES } from "../../../apps/desktop/src/renderer/workbench/base-kinds.ts";
import "../../../apps/desktop/src/renderer/browser/browser-kind.ts";
import "../../../apps/desktop/src/renderer/terminal/terminal-kind.ts";
import { defineTabView } from "../../../apps/desktop/src/renderer/workbench/tab-views.ts";
import { workbenchStyles } from "../../../apps/desktop/src/renderer/workbench/workbench.stylex.ts";
import { Changes } from "./changes.tsx";
import { BRANCH } from "./fixtures.ts";

const styles = create({
  fill: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  grow: { flex: 1, minWidth: 0 },
  address: {
    flex: 1,
    minWidth: 0,
    paddingBlock: space.s1,
    paddingInline: space.s3,
    borderRadius: radius.pill,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    textAlign: "center",
  },
  page: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    gap: space.s4,
    padding: space.s8,
    backgroundColor: "#fbf6ee",
    color: "#3a2a1c",
  },
  pageTitle: { fontSize: 28, lineHeight: "34px", fontWeight: 600 },
  photo: { flex: 1, minHeight: 0, borderRadius: radius.card, backgroundColor: "#e5d3b8" },
  terminal: {
    flex: 1,
    minHeight: 0,
    margin: 0,
    overflow: "hidden",
    padding: space.s3,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: "18px",
    whiteSpace: "pre",
    color: role.contentSecondary,
  },
});

function Browser(): ReactElement {
  return (
    <div {...props(styles.fill)}>
      <div {...props(workbenchStyles.toolbar, hairline.blockEnd)}>
        <Button size="sm" iconOnly icon="arrow-left" aria-label="Back" />
        <Button size="sm" iconOnly icon="arrow-right" aria-label="Forward" />
        <Button size="sm" iconOnly icon="refresh" aria-label="Reload" />
        <span {...props(text.base, styles.address)}>localhost:3000</span>
        <Button size="sm" iconOnly icon="more-horizontal" aria-label="More" />
      </div>
      <div {...props(styles.page)}>
        <div {...props(styles.pageTitle)}>Bread, baked this morning.</div>
        <div {...props(styles.photo)} />
      </div>
    </div>
  );
}

const SHELL = `~/Developer/nyte ${BRANCH}
$ pnpm --dir apps/desktop test shell

 ✓ shell/layout.test.tsx (14)
 ✓ shell/window-layout.test.ts (22)
 ✓ workbench/workbench-stage.test.tsx (9)

 Test Files  3 passed (3)
      Tests  45 passed (45)

~/Developer/nyte ${BRANCH}
$ `;

function Terminal(): ReactElement {
  return <pre {...props(styles.terminal)}>{SHELL}</pre>;
}

// A tab passes its own props, which the drawn panel has no use for.
const ChangesTab = (): ReactElement => <Changes />;

const nothing = (): void => undefined;

// base-kinds.ts: the tab takes the icon the rail already gives Changes. git-branch stays the branch's.
Object.assign(CHANGES, { icon: "diff" });

defineTabView({ kind: "editor", Panel: ChangesTab, launch: { repeats: false, open: nothing } });
defineTabView({ kind: "changes", Panel: ChangesTab, launch: { repeats: false, open: nothing } });
defineTabView({
  kind: "browser",
  name: () => "Rosa’s",
  Panel: Browser,
  launch: { repeats: true, open: nothing },
});
defineTabView({
  kind: "terminal",
  name: () => "zsh",
  Panel: Terminal,
  launch: { repeats: true, open: nothing },
});
