import { findLanguage } from "@nyte-ai/schema";
import type { LanguageName } from "@nyte-ai/schema";
import { languageDocument } from "@nyte-ai/sdk";
import type { LanguageApi, LanguageDocument, TextChange, WorkspaceId } from "@nyte-ai/sdk";
import { languageFor } from "../data/language.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { fileActions } from "./file-store.ts";

interface Held {
  readonly document: Promise<LanguageDocument | null>;
  sent: Promise<unknown>;
}

interface Workspace {
  readonly api: LanguageApi;
  readonly held: Map<string, Held>;
  readonly wanted: Set<LanguageName>;
}

const workspaces = new Map<string, Workspace>();

export const languageDocuments = {
  /** Records an edit the editor made, as LSP orders changes; `text` is the whole new text, read only if the file opens now. */
  edited(
    workspace: string,
    path: string,
    changes: readonly TextChange[],
    text: () => string,
  ): void {
    const found = workspaces.get(workspace);
    const language = findLanguage(path)?.name;

    if (found === undefined || language === undefined || !found.wanted.has(language)) return;
    const held = found.held.get(path);

    if (held === undefined) {
      open(found, path, text());

      return;
    }

    held.sent = Promise.all([held.sent, held.document]).then(async (settled) => {
      const document = settled[1];

      if (document !== null) await document.edit(changes);
    });
  },

  /** The workspace's language API, `api` if already connected, once the view's unsaved files of `path`'s language are open in it. */
  async connect(
    view: WorkbenchViewKey,
    project: { readonly id: WorkspaceId; readonly path: string },
    path: string,
    api?: LanguageApi,
  ): Promise<LanguageApi> {
    const connected = api ?? (await languageFor(project.id));
    const language = findLanguage(path)?.name;
    const found = workspaces.get(project.path) ?? {
      api: connected,
      held: new Map(),
      wanted: new Set(),
    };

    workspaces.set(project.path, found);

    if (language === undefined) return connected;
    found.wanted.add(language);

    for (const buffer of fileActions.documents(view)) {
      if (
        findLanguage(buffer.path)?.name === language &&
        !found.held.has(buffer.path) &&
        buffer.contents !== buffer.savedContents
      ) {
        open(found, buffer.path, buffer.contents);
      }
    }

    await Promise.all(
      [...found.held.values()].map((held) => Promise.all([held.document, held.sent])),
    ).catch(() => undefined);

    return connected;
  },

  /** Hands a file back to the disk when no editor holds it any more. */
  closed(workspace: string, path: string): void {
    const found = workspaces.get(workspace);
    const held = found?.held.get(path);

    if (found === undefined || held === undefined) return;
    found.held.delete(path);
    void Promise.all([held.document, held.sent])
      .then((settled) => settled[0]?.close())
      .catch(() => undefined);
  },
};

function open(workspace: Workspace, path: string, text: string): void {
  const document = languageDocument(workspace.api, path, text).catch(() => null);

  workspace.held.set(path, { document, sent: document });
}
