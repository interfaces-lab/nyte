import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { EditorChange } from "@nyte-ai/ui/diffs/edit";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import {
  completionInsert,
  continuesWord,
  rankCompletions,
  WORD_CHARACTER,
  wordStart,
} from "./completion.ts";
import type { RankedCompletion } from "./completion.ts";
import type { ItemEditor } from "./file-code-view.tsx";
import type { LanguageApi } from "./language-api.ts";
import { languageDocuments } from "./language-documents.ts";
import { lineText } from "./line-text.ts";
import { findLanguage } from "./language-types.ts";
import type {
  CompletionItem,
  CompletionList,
  CompletionResolveToken,
  CompletionTrigger,
  TextPosition,
} from "./language-types.ts";
import { editorRange } from "./pierre-language.ts";

const QUICK_MS = 50;

const PAGE_ROWS = 10;

const PAIRS = new Set(["()", "[]", "{}", '""', "''", "``"]);

interface Asked {
  readonly line: number;
  readonly start: number;
  readonly requested: TextPosition;
  readonly explicit: boolean;
}

interface Session extends Asked {
  readonly list: CompletionList;
}

export interface CompletionPopup {
  readonly anchor: DOMRect;
  readonly ranked: readonly RankedCompletion[];
  readonly selected: number;
}

/**
 * Code completion for one file's editor. Asks the folder's language server for completions when
 * the user types a trigger character, pauses in a word, or presses ⌃Space. Filters them as the
 * word grows, and inserts the one picked. The editor feeds it keys, edits, caret moves and scrolls, and gets back the
 * popup to show. Does nothing for a read-only file or one outside the folder.
 */
export function useCompletion(input: {
  readonly path: string;
  /** The folder's language API and the folder, undefined for a file outside it. */
  readonly workspace: { readonly api: LanguageApi; readonly path: string } | undefined;
  readonly readOnly: boolean;
  readonly editor: () => ItemEditor | undefined;
}) {
  const [popup, setPopup] = useState<CompletionPopup>();
  const session = useRef<Session | undefined>(undefined);
  const asked = useRef<Asked | undefined>(undefined);
  const ranked = useRef<TextPosition | undefined>(undefined);
  const ticket = useRef(0);
  const applying = useRef(false);
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const workspace = input.workspace;
  const triggers = workspace === undefined ? undefined : findLanguage(input.path)?.triggers;

  useMountEffect(() => () => clearTimeout(pause.current));

  const resolved = useRef(new Map<CompletionResolveToken, Promise<CompletionItem | null>>());

  const resolving = (token: CompletionResolveToken): Promise<CompletionItem | null> => {
    const held = resolved.current.get(token);

    if (held !== undefined) return held;
    const asked =
      workspace === undefined
        ? Promise.resolve(null)
        : workspace.api.resolveCompletion({ token }).catch(() => null);

    resolved.current.set(token, asked);

    return asked;
  };

  const chosen = popup?.ranked[popup.selected]?.item;
  const token = chosen?.resolve ?? null;
  const [details, setDetails] = useState<{
    readonly token: CompletionResolveToken;
    readonly item: CompletionItem | null;
  }>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- asks the language server for the selected suggestion's details
  useEffect(() => {
    if (token === null) return undefined;
    let current = true;

    void resolving(token).then((item) => {
      if (current) setDetails({ token, item });
    });

    return () => {
      current = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the token names the suggestion
  }, [token]);

  const caretNow = (): { readonly position: TextPosition; readonly line: string } | undefined => {
    const editor = input.editor();
    const selections = editor?.getViewState().selections;
    const only = selections?.length === 1 ? selections[0] : undefined;

    if (
      editor === undefined ||
      only === undefined ||
      only.start.line !== only.end.line ||
      only.start.character !== only.end.character
    ) {
      return undefined;
    }

    const line = lineText(editor, only.end.line);

    return line === undefined
      ? undefined
      : { position: { line: only.end.line, utf16Column: only.end.character }, line };
  };

  const close = (): void => {
    applying.current = false;
    ticket.current += 1;
    clearTimeout(pause.current);
    pause.current = undefined;
    session.current = undefined;
    asked.current = undefined;
    ranked.current = undefined;
    setPopup(undefined);
  };

  const wordRect = (current: Asked): DOMRect | undefined =>
    input.editor()?.getRangeRect({
      start: { line: current.line, character: current.start },
      end: { line: current.line, character: current.start },
    });

  const show = (current: Session): void => {
    const at = caretNow();
    const anchor = wordRect(current);

    if (
      at === undefined ||
      anchor === undefined ||
      at.position.line !== current.line ||
      !continuesWord(at.line, current.start, at.position.utf16Column)
    ) {
      close();

      return;
    }

    const rows = rankCompletions(current.list.items, at.line, at.position, current.start);

    if (rows.length === 0 && !current.explicit) {
      close();

      return;
    }

    asked.current = undefined;
    session.current = { ...current, explicit: false };
    ranked.current = at.position;
    setPopup({ anchor, ranked: rows, selected: 0 });
  };

  const begin = async (trigger: CompletionTrigger, explicit: boolean): Promise<void> => {
    const at = caretNow();

    if (workspace === undefined || at === undefined || input.readOnly || triggers === undefined) {
      return;
    }

    clearTimeout(pause.current);
    pause.current = undefined;
    ticket.current += 1;
    const mine = ticket.current;

    const question: Asked = {
      line: at.position.line,
      start: wordStart(at.line, at.position.utf16Column),
      requested: at.position,
      explicit,
    };

    asked.current = question;

    const list = await languageDocuments
      .ready(workspace.path)
      .then(() => workspace.api.completion({ path: input.path, position: at.position, trigger }))
      .then((answer) => {
        resolved.current.clear();

        return answer;
      })
      .catch(() => undefined);

    if (ticket.current !== mine || list === undefined) return;
    show({ ...question, list });
  };

  const refilter = (): void => {
    const current = session.current;
    const at = caretNow();

    if (current === undefined) return;

    if (
      at !== undefined &&
      ranked.current?.line === at.position.line &&
      ranked.current.utf16Column === at.position.utf16Column
    ) {
      return;
    }

    show(current);
  };

  const accept = async (index: number): Promise<void> => {
    const current = session.current;
    const picked = popup?.ranked[index]?.item;
    const editor = input.editor();

    if (current === undefined || picked === undefined || editor === undefined) return;
    close();
    const mine = ticket.current;
    const version = editor.getEditState()?.document.version;

    const item = picked.resolve === null ? picked : ((await resolving(picked.resolve)) ?? picked);

    const document = editor.getEditState()?.document;
    const at = caretNow();

    if (
      ticket.current !== mine ||
      document === undefined ||
      document.version !== version ||
      at === undefined
    ) {
      return;
    }

    const insert = completionInsert(item, {
      line: at.line,
      caret: at.position,
      requested: current.requested,
      start: current.start,
    });

    const main = { range: editorRange(insert.range), newText: document.normalizeEol(insert.text) };
    const start = document.offsetAt(main.range.start);

    const extra = item.additionalEdits.map((edit) => ({
      range: editorRange(edit.range),
      newText: document.normalizeEol(edit.text),
    }));

    const before = extra.reduce((shift, edit) => {
      const end = document.offsetAt(edit.range.end);

      return end <= start
        ? shift + edit.newText.length - (end - document.offsetAt(edit.range.start))
        : shift;
    }, 0);

    const from =
      start + before + document.normalizeEol(insert.text.slice(0, insert.caret.start)).length;

    const to =
      from +
      document.normalizeEol(
        insert.text.slice(insert.caret.start, insert.caret.start + insert.caret.length),
      ).length;

    applying.current = true;
    editor.applyEdits([...extra, main]);
    const after = editor.getEditState()?.document ?? document;

    editor.setSelections([
      {
        start: after.positionAt(from),
        end: after.positionAt(to),
        direction: to > from ? "forward" : "none",
      },
    ]);
    applying.current = false;
  };

  const move = (event: KeyboardEvent<HTMLElement>, shown: CompletionPopup, to: number): void => {
    event.preventDefault();
    event.stopPropagation();
    setPopup({ ...shown, selected: to });
  };

  return {
    popup,
    detail: (details?.token === token ? details.item : undefined) ?? chosen,
    close,
    pick: (index: number): void => void accept(index),
    keyDown: (event: KeyboardEvent<HTMLElement>): void => {
      if (event.nativeEvent.isComposing) return;
      const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

      if (
        event.code === "Space" &&
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        void begin({ kind: "invoked" }, true);

        return;
      }

      if (popup === undefined || !plain) return;
      const count = popup.ranked.length;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();

        return;
      }

      if (count === 0) return;

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        move(event, popup, (popup.selected + (event.key === "ArrowDown" ? 1 : -1) + count) % count);

        return;
      }

      if (event.key === "PageDown" || event.key === "PageUp") {
        const step = event.key === "PageDown" ? PAGE_ROWS : -PAGE_ROWS;

        move(event, popup, Math.min(count - 1, Math.max(0, popup.selected + step)));

        return;
      }

      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        void accept(popup.selected);
      }
    },
    edited: (changes: readonly EditorChange[]): void => {
      if (applying.current) return;
      const change = changes.length === 1 ? changes[0] : undefined;

      const typed =
        change === undefined
          ? undefined
          : change.text.length === 1
            ? change.text
            : PAIRS.has(change.text)
              ? change.text.charAt(0)
              : undefined;

      if (change !== undefined && change.text === "" && session.current !== undefined) {
        refilter();

        return;
      }

      if (typed === undefined) {
        close();

        return;
      }

      if (triggers?.includes(typed) === true) {
        close();
        void begin({ kind: "character", character: typed }, false);

        return;
      }

      if (!WORD_CHARACTER.test(typed)) {
        close();

        return;
      }

      if (session.current?.list.incomplete === true) {
        refilter();
        void begin({ kind: "incomplete" }, false);

        return;
      }

      if (session.current !== undefined) {
        refilter();

        return;
      }

      if (asked.current !== undefined && pause.current === undefined) return;
      const at = caretNow();
      const start = at === undefined ? 0 : wordStart(at.line, at.position.utf16Column);

      if (at === undefined || /\p{N}/u.test(at.line.charAt(start))) return;
      clearTimeout(pause.current);
      asked.current = { line: at.position.line, start, requested: at.position, explicit: false };
      pause.current = setTimeout(() => {
        pause.current = undefined;
        void begin({ kind: "invoked" }, false);
      }, QUICK_MS);
    },
    moved: (): void => {
      if (applying.current) return;

      if (session.current !== undefined) {
        refilter();

        return;
      }

      const pending = asked.current;
      const at = caretNow();

      if (
        pending !== undefined &&
        (at === undefined ||
          at.position.line !== pending.line ||
          !continuesWord(at.line, pending.start, at.position.utf16Column))
      ) {
        close();
      }
    },
    scrolled: (): void => {
      const current = session.current;

      if (current === undefined) return;
      const anchor = wordRect(current);

      if (anchor === undefined) close();
      else setPopup((shown) => (shown === undefined ? shown : { ...shown, anchor }));
    },
  };
}
