import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workspaceFile } from "../workbench/paths.ts";
import { editorSettings, useEditorSetting } from "./editor-settings.ts";
import { BlameText } from "./file-code-view.tsx";
import type { FileTab } from "./file-store.ts";
import { errorMessage } from "../../shared/error-message.ts";

interface BlameLine {
  readonly author: string;
  readonly at: number;
  readonly commit: string;
}

type Blame =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly lines: ReadonlyMap<number, BlameLine> };

async function readBlame(
  connection: Connection,
  view: WorkbenchViewKey,
  path: string,
): Promise<ReadonlyMap<number, BlameLine>> {
  const root = (await connection.call("git.status", { folder: view })).repository?.root;
  const relative = workspaceFile(path, [view])?.relative;

  if (root === undefined || relative === undefined) {
    throw new Error("This file isn't in a Git repository.");
  }
  const inside = view.startsWith(`${root}/`) ? `${view.slice(root.length + 1)}/` : "";
  const blame = await connection.call("git.blame", { folder: view, path: `${inside}${relative}` });
  const commits = new Map(blame.commits.map((commit) => [commit.id, commit]));
  const lines = new Map<number, BlameLine>();

  for (const range of blame.ranges) {
    const commit = range.commit === undefined ? undefined : commits.get(range.commit);

    if (commit === undefined) continue;

    for (let line = range.start; line < range.start + range.count; line += 1) {
      lines.set(line, { author: commit.author, at: commit.time * 1000, commit: commit.id });
    }
  }

  return lines;
}

/** The status bar's Git blame for the caret's line, while the setting is on. A file with unsaved edits waits for its save. */
export function FileBlame(input: {
  readonly connection: Connection;
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab;
  readonly version: string;
  readonly active: boolean;
  readonly dirty: boolean;
  readonly caret: Parameters<typeof BlameText>[0]["caret"];
}): ReactElement | null {
  const { connection, viewKey, file, dirty } = input;
  const gitBlame = useEditorSetting(editorSettings.gitBlame);
  const enabled = gitBlame && input.active && !dirty;
  const key = `${file.path}\n${input.version}`;
  const [blame, setBlame] = useState<{ readonly key: string; readonly blame: Blame }>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the file's blame from the server for the version shown
  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;

    void readBlame(connection, viewKey, file.path).then(
      (lines) => {
        if (current) setBlame({ key, blame: { kind: "ready", lines } });
      },
      (cause: unknown) => {
        if (current) {
          setBlame({
            key,
            blame: {
              kind: "failed",
              message: errorMessage(cause),
            },
          });
        }
      },
    );

    return () => {
      current = false;
    };
  }, [connection, viewKey, file.path, key, enabled]);

  if (!gitBlame) return null;
  const shown: Blame = blame?.key === key ? blame.blame : { kind: "loading" };

  const blameAt = (line: number): string => {
    const blameLine = shown.kind === "ready" ? shown.lines.get(line) : undefined;

    return dirty
      ? "Save the file to see up-to-date Git blame."
      : shown.kind === "failed"
        ? shown.message
        : shown.kind === "loading"
          ? "Loading Git blame…"
          : blameLine === undefined
            ? "No Git blame for this line."
            : `${blameLine.author} · ${new Date(blameLine.at).toLocaleDateString()} · ${blameLine.commit.slice(0, 7)}`;
  };

  return (
    <BlameText
      caret={input.caret}
      revision={file.navigationRevision}
      target={file.target}
      describe={blameAt}
    />
  );
}
