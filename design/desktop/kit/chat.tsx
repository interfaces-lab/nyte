import type { ChatsRow } from "@nyte-ai/sdk/server";
import type { Connection } from "@nyte-ai/sdk/connect";
import { BubbleContent } from "@nyte-ai/ui/bubble";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Message } from "@nyte-ai/ui/message";
import { Row } from "@nyte-ai/ui/row";
import { Toggle } from "@nyte-ai/ui/toggle";
import { create, props } from "@stylexjs/stylex";
import type { CSSProperties, ReactElement } from "react";
import { FilesChangedCard } from "../../../apps/desktop/src/renderer/chat/files-changed-card.tsx";
import { MarkdownAnswer } from "../../../apps/desktop/src/renderer/chat/markdown-answer.tsx";
import { transcriptStyles } from "../../../apps/desktop/src/renderer/chat/transcript.stylex.ts";
import {
  bubbleStyles,
  messageStyles,
  turnStyles,
} from "../../../apps/desktop/src/renderer/chat/user-message.stylex.ts";
import {
  PaneAction,
  PaneActions,
  PaneBody,
  PaneHeader,
  PaneTitle,
} from "../../../apps/desktop/src/renderer/chrome/pane-chrome.tsx";
import { Composer } from "../../../apps/desktop/src/renderer/composer/composer.tsx";
import { ComposerFooterBar } from "../../../apps/desktop/src/renderer/composer/context-bar.tsx";
import { usePane } from "../../../apps/desktop/src/renderer/layout/pane-layout.tsx";
import { chatDockStyles } from "../../../apps/desktop/src/renderer/screens/chat-dock.stylex.ts";
import { WorkbenchToggle } from "../../../apps/desktop/src/renderer/workbench/workbench-toggle.tsx";
import { BRANCH, MODELS, TALK } from "./fixtures.ts";
import { PaneMenu } from "./menus.tsx";

const styles = create({
  stage: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
});

const noop = (): void => undefined;
/** The composer and the row under it. The app measures this. */
const DOCK = 66;

const EMPTY = { text: "", selectionStart: 0, selectionEnd: 0 };

export function ChatHead({
  row,
  folder,
  workbenchSide,
  workbenchOpen,
  menuOpen,
  menuPlace,
}: {
  readonly row: ChatsRow;
  readonly folder: string;
  readonly workbenchSide: "left" | "right";
  readonly workbenchOpen: boolean;
  readonly menuOpen: boolean;
  readonly menuPlace: CSSProperties;
}): ReactElement {
  const pane = usePane();

  return (
    <PaneHeader edge={pane.topStart ? "lead" : pane.topEdge ? "top" : "inner"}>
      {workbenchSide === "left" && (
        <span data-kit-start-toggle="">
          <Toggle
            size="sm"
            iconOnly
            indicator="glyph"
            aria-label="Workbench"
            pressed={workbenchOpen}
            onPressedChange={noop}
          >
            <PanelToggleIcon side="left" visible={workbenchOpen} size="sm" />
          </Toggle>
        </span>
      )}
      <PaneTitle label={row.title} detail="nyte" />
      <PaneActions>
        <PaneMenu split={pane.groups > 1} open={menuOpen && pane.focused} place={menuPlace} />
        {pane.groups > 1 && <PaneAction label="Close Pane" icon="x" onClick={noop} />}
        {workbenchSide === "right" && (
          <WorkbenchToggle folder={folder} mac primary={pane.focused} />
        )}
      </PaneActions>
    </PaneHeader>
  );
}

export function ChatBody({
  row,
  connection,
}: {
  readonly row: ChatsRow;
  readonly connection: Connection;
}): ReactElement {
  const talk = TALK[row.id];

  return (
    <PaneBody dims>
      <div {...props(styles.stage)}>
        <div {...props(transcriptStyles.frame)}>
          <div {...props(transcriptStyles.viewport, transcriptStyles.docked(DOCK))}>
            <div {...props(transcriptStyles.column)}>
              <div {...props(transcriptStyles.turn)}>
                <div {...props(turnStyles.userRow)}>
                  <Message align="end" {...props(messageStyles.end)}>
                    <BubbleContent render={<Row variant="bare" xstyle={bubbleStyles.default} />}>
                      {talk?.prompt}
                    </BubbleContent>
                  </Message>
                </div>
                <MarkdownAnswer
                  markdown={talk?.answer ?? ""}
                  parts={
                    [{ kind: "text", id: "a", live: false, markdown: talk?.answer ?? "" }] as never
                  }
                  streaming={false}
                  ended
                  latest
                  atMs={Date.now() - 120_000}
                  workedMs={94_000}
                  onFork={noop}
                />
                <FilesChangedCard files={talk?.files ?? []} onOpenChanges={noop} />
              </div>
            </div>
          </div>
        </div>
        <div data-kit-dock="" {...props(chatDockStyles.dock)}>
          <div {...props(chatDockStyles.composerGroup)}>
            <Composer
              variant="follow-up"
              document={EMPTY}
              onDocumentChange={noop}
              onSubmit={noop}
              onFilesSelected={async () => undefined}
              modelsView={MODELS}
              model={{ provider: "anthropic", id: "claude-opus-5-6" }}
              thinking="high"
              onSelectModel={noop}
              onStarModel={noop}
            />
            <ComposerFooterBar
              connection={connection}
              repository={{ root: "/", branch: BRANCH, head: "a1b2c3d" }}
            />
          </div>
        </div>
      </div>
    </PaneBody>
  );
}
