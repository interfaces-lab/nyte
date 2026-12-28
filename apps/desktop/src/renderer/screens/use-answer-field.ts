import type { ActivityRecord, ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { joinViews, shownView } from "@nyte-ai/sdk/view";
import type { ComposerDocumentState } from "@nyte-ai/sdk/view";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import { useState } from "react";
import { composerDrafts, draftHasContent } from "../composer/drafts.ts";
import type { DraftOwner } from "../composer/drafts.ts";

interface Answering {
  readonly dock: QuestionDock;
  readonly submit: () => Promise<void>;
  /** Goes back to the message, with what was typed as the answer added to it. */
  readonly stop: () => void;
}

export interface AnswerField {
  readonly dock: QuestionDock | undefined;
  readonly answering: Answering | undefined;
  readonly open: (() => void) | undefined;
}

const EMPTY: ComposerDocumentState = { text: "", selectionStart: 0, selectionEnd: 0 };

const fieldKey = (dock: QuestionDock, index: number): string =>
  `${dock.record.id}:${String(index)}`;

/** The composer answers a question that arrives while it is empty, and one the owner chose Type Answer for. */
export function useAnswerField(
  dock: QuestionDock | undefined,
  owner: DraftOwner,
  messageEmpty: boolean,
  changeMessage: (document: ComposerDocumentState) => void,
): AnswerField {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [asked, setAsked] = useState<string>();

  if (dock?.ownWords !== true) return { dock, answering: undefined, open: undefined };
  const field = fieldKey(dock, dock.current);
  const open = (key: string): void => setOpened((current) => new Set([...current, key]));

  if (asked !== dock.record.id) {
    setAsked(dock.record.id);

    if (messageEmpty) open(field);
  }
  const close = (): void =>
    setOpened((current) => new Set([...current].filter((key) => key !== field)));

  const answering: Answering = {
    dock,
    submit: async () => {
      const { kind } = await dock.advance();

      if (kind === "next") open(fieldKey(dock, dock.current + 1));
      else if (kind === "failed" && draftHasContent(composerDrafts.get(owner))) close();
    },
    stop: () => {
      close();

      if (dock.document.text === "") return;
      dock.changeDocument(EMPTY);
      changeMessage(
        joinViews(shownView(composerDrafts.get(owner)), {
          document: dock.document,
          attachments: [],
        }).document,
      );
    },
  };

  return {
    dock: {
      ...dock,
      select: (label) => {
        dock.select(label);

        if (!dock.field.multiple) close();
      },
    },
    answering: opened.has(field) && !dock.pending && !dock.settled ? answering : undefined,
    open: opened.has(field) ? undefined : () => open(field),
  };
}

/** Whether what is sent now reaches the agent only after the owner answered it or its subagent. */
export function waitsForAnswer(
  run: ChatsRunView | undefined,
  chat: IdChat,
  asks: readonly (ActivityRecord | undefined)[],
): boolean {
  return (
    run?.waiting?.on === "owner" ||
    (run?.waiting?.on === "subagent" &&
      asks.some((ask) => ask !== undefined && ask.chat !== chat && ask.late !== true))
  );
}
