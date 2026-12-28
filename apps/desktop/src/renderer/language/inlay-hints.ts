import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useLayoutEffect, useState } from "react";
import { editorSettings, useEditorSetting } from "../lib/editor-settings.ts";
import type { InlayHintItem } from "./lsp-features.ts";
import type { LspRange } from "./lsp.ts";

interface InlayHintsSource {
  readonly request: (range: LspRange, signal: AbortSignal) => Promise<readonly InlayHintItem[]>;
  readonly editor: () => Editor<"file"> | undefined;
  /** The times to ask again that the server tells of, or undefined for a server that tells of none. */
  readonly refreshes: ((signal: AbortSignal) => AsyncIterable<unknown>) | undefined;
}

/** The inlay hints of a file's editor while the Inline type hints setting is on, asked for again when the file is in front again. */
export function useInlayHints(source: InlayHintsSource, active: boolean | undefined): InlayHints {
  const [hints] = useState(() => new InlayHints(source));
  const on = useEditorSetting(editorSettings.inlayHints);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the hints are drawn in Pierre's editor, which React doesn't draw
  useLayoutEffect(() => hints.show(on), [hints, on]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a file in front again can have other hints, after another file changed
  useLayoutEffect(() => {
    if (active !== false) hints.refresh();
  }, [hints, active]);

  useMountEffect(() => () => hints.stop());

  return hints;
}

const REFRESH_MS = 250;

/** Shows a language server's inlay hints in a file's editor, and asks for them again when the text changes or the server says. */
export class InlayHints {
  private readonly source: InlayHintsSource;

  private hints: readonly InlayHintItem[] = [];

  private following: AbortController | undefined;

  private drawn: Editor<"file"> | undefined;

  private timer: ReturnType<typeof setTimeout> | undefined;

  private request: AbortController | undefined;

  constructor(source: InlayHintsSource) {
    this.source = source;
  }

  /** Turns the hints on, which asks the server for them and follows when to ask again, or off, which takes them out of the editor. */
  show(on: boolean): void {
    this.stop();
    this.following = on ? new AbortController() : undefined;
    if (this.following === undefined) {
      this.draw();

      return;
    }
    void this.follow(this.following.signal).catch(() => undefined);
    this.refresh();
  }

  /** Draws the hints in an editor that took over the file, and asks for them again. */
  attach(): void {
    if (this.source.editor() === this.drawn) return;
    this.draw();
    this.refresh();
  }

  /** Asks the server for the file's hints a moment from now, in place of a question not yet answered. Until the answer, the editor moves the hints with the text. */
  refresh(): void {
    if (this.following === undefined) return;
    clearTimeout(this.timer);
    this.request?.abort();
    this.timer = setTimeout(() => void this.load().catch(() => undefined), REFRESH_MS);
  }

  /** Stops asking. */
  stop(): void {
    clearTimeout(this.timer);
    this.request?.abort();
    this.following?.abort();
  }

  private async follow(signal: AbortSignal): Promise<void> {
    for await (const _refresh of this.source.refreshes?.(signal) ?? []) this.refresh();
  }

  private async load(): Promise<void> {
    const document = this.source.editor()?.getEditState()?.document;

    if (document === undefined) return;
    const request = new AbortController();
    this.request = request;
    const last = document.lineCount - 1;
    const hints = await this.source.request(
      {
        start: { line: 0, character: 0 },
        end: { line: last, character: document.getLineLength(last) },
      },
      request.signal,
    );

    if (request.signal.aborted) return;
    this.hints = hints;
    this.draw();
  }

  private draw(): void {
    const editor = this.source.editor();

    if (editor?.getEditState() === undefined) return;
    this.drawn = editor;
    editor.setInlays(this.following === undefined ? [] : this.hints.map(inlay));
  }
}

const LONGEST = 43;

function inlay({ position, label, paddingLeft, paddingRight }: InlayHintItem) {
  return {
    position,
    attributes: {
      "data-inlay": label.length > LONGEST ? `${label.slice(0, LONGEST - 1)}…` : label,
      title: label,
      ...(paddingLeft && { "data-padding-left": "" }),
      ...(paddingRight && { "data-padding-right": "" }),
    },
  };
}
