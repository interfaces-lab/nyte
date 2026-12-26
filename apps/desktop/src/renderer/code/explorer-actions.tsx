import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { mentionFileAt } from "../lib/use-folder-files.ts";
import { addToChat, NO_CHAT } from "../shared/add-to-chat.ts";
import { baseName } from "./format.ts";
import { moveEntry } from "./move-entry.ts";
import type { MovedEntry } from "./move-entry.ts";
import type { MoveQuestion } from "./move-question.tsx";
import { errorMessage } from "../../shared/error-message.ts";

export type ExplorerPrompt =
  | {
      readonly kind: "create-file";
      readonly id: number;
      readonly directory: string;
    }
  | {
      readonly kind: "create-folder";
      readonly id: number;
      readonly directory: string;
    }
  | {
      readonly kind: "rename";
      readonly id: number;
      readonly sourcePath: string;
      readonly entryKind: "file" | "folder";
    };

export type ExplorerPromptOutcome =
  | { readonly kind: "created-file"; readonly path: string }
  | { readonly kind: "created-folder"; readonly path: string }
  | { readonly kind: "renamed"; readonly from: string; readonly to: string };

export function stripTrailingSlash(path: string): string {
  return path.replace(/\/+$/u, "");
}

export function parentDirectory(path: string): string {
  const clean = stripTrailingSlash(path);
  const slash = clean.lastIndexOf("/");

  return slash <= 0 ? "" : clean.slice(0, slash);
}

/** What a typed name stands for in `directory`, or undefined when it leads out of the folder. */
export function typedPath(directory: string, name: string): string | undefined {
  const parts: string[] = [];

  for (const part of `${directory}/${name}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return undefined;
  }

  return parts.join("/");
}

export function joinAbsolutePath(folder: string, relative: string): string {
  const root = stripTrailingSlash(folder);
  const clean = stripTrailingSlash(relative);

  return clean.length === 0 ? root : `${root}/${clean}`;
}

export function addPathToChat(path: string, kind: "file" | "folder"): void {
  if (addToChat({ reference: { kind: "file", file: mentionFileAt(path, kind) } })) return;
  toast.add({
    type: "error",
    title: `Couldn’t add ${baseName(path)} to the chat`,
    description: NO_CHAT,
  });
}

function promptMetadata(prompt: ExplorerPrompt): {
  readonly icon: IconName;
  readonly heading: string;
  readonly inputLabel: string;
  readonly placeholder: string;
  readonly entryKind: "file" | "folder";
  readonly directory: string;
  readonly initialValue: string;
} {
  switch (prompt.kind) {
    case "create-file":
      return {
        icon: "file-add",
        heading: "New File",
        inputLabel: "New file path",
        placeholder: "filename.ts",
        entryKind: "file",
        directory: stripTrailingSlash(prompt.directory),
        initialValue: "",
      };
    case "create-folder":
      return {
        icon: "folder-add",
        heading: "New Folder",
        inputLabel: "New folder path",
        placeholder: "folder-name",
        entryKind: "folder",
        directory: stripTrailingSlash(prompt.directory),
        initialValue: "",
      };
    case "rename":
      return {
        icon: "pencil",
        heading: "Rename",
        inputLabel: "New name",
        placeholder: "New name",
        entryKind: prompt.entryKind,
        directory: parentDirectory(prompt.sourcePath),
        initialValue: baseName(prompt.sourcePath),
      };
    default: {
      const exhaustive: never = prompt;

      return exhaustive;
    }
  }
}

export function warnMoved(from: string, moved: MovedEntry): void {
  if (moved.warning === undefined) return;
  toast.add({
    type: "warning",
    title: `Moved ${baseName(from)}, but some references weren’t updated`,
    description: moved.warning,
  });
}

export function ExplorerActionBar({
  prompt,
  connection,
  folder,
  question,
  onCancel,
  onComplete,
}: {
  readonly prompt: ExplorerPrompt;
  readonly connection: Connection;
  readonly folder: string;
  readonly question: MoveQuestion;
  readonly onCancel: () => void;
  readonly onComplete: (outcome: ExplorerPromptOutcome) => void;
}): ReactElement {
  const [meta] = useState(() => promptMetadata(prompt));
  const [value, setValue] = useState(meta.initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useMountEffect(() => {
    const field = inputRef.current;

    if (field === null) return;
    field.focus();

    if (prompt.kind === "rename") {
      const dot = prompt.entryKind === "file" ? meta.initialValue.lastIndexOf(".") : -1;

      if (dot > 0) {
        field.setSelectionRange(0, dot);
      } else {
        field.select();
      }
    }
  });

  const submit = async (): Promise<void> => {
    if (busy) return;

    const typed = value.trim();
    const makesFolder = prompt.kind === "create-folder" || typed.endsWith("/");
    const targetPath = typedPath(meta.directory, typed);

    const refuse = (message: string): void => {
      setError(message);
      inputRef.current?.focus();
    };

    if (targetPath === undefined) return refuse("Enter a path inside this folder.");
    if (
      targetPath === "" ||
      targetPath === meta.directory ||
      (prompt.kind === "rename" && prompt.entryKind === "file" && typed.endsWith("/"))
    ) {
      return refuse(meta.entryKind === "file" ? "Enter a file name." : "Enter a folder name.");
    }

    if (prompt.kind === "rename" && targetPath === stripTrailingSlash(prompt.sourcePath)) {
      onCancel();

      return;
    }

    setBusy(true);
    setError(null);

    try {
      switch (prompt.kind) {
        case "create-file":
        case "create-folder":
          if (!makesFolder) {
            await connection.call("files.write", {
              folder,
              path: targetPath,
              text: "",
              expect: "absent",
            });
            onComplete({ kind: "created-file", path: targetPath });

            return;
          }
          await connection.call("files.mkdir", { folder, path: targetPath });
          onComplete({ kind: "created-folder", path: targetPath });

          return;
        case "rename": {
          const from = stripTrailingSlash(prompt.sourcePath);

          const move = { from, to: targetPath, entryKind: prompt.entryKind };
          const plain = await question.ask(connection, folder, [move]);

          if (plain === undefined) {
            setBusy(false);

            return;
          }
          const moved = await moveEntry(connection, folder, move, !plain.has(from));

          warnMoved(from, moved);
          onComplete({ kind: "renamed", from, to: targetPath });

          return;
        }
        default: {
          const exhaustive: never = prompt;

          return exhaustive;
        }
      }
    } catch (cause: unknown) {
      setError(errorMessage(cause));
      setBusy(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  return (
    <div {...props(styles.bar, hairline.ringAfter)}>
      <div {...props(styles.header)}>
        <span {...props(styles.heading)}>
          <Icon name={meta.icon} size="sm" />
          <span>{meta.heading}</span>
        </span>
        {meta.directory.length > 0 && (
          <span title={meta.directory} {...props(styles.location, truncate)}>
            {`${meta.directory}/`}
          </span>
        )}
        <Button
          size="sm"
          variant="ghost"
          iconOnly
          icon="x"
          aria-label="Cancel"
          disabled={busy}
          xstyle={styles.closeButton}
          onClick={onCancel}
        />
      </div>
      <div {...props(styles.inputRow)}>
        <Input
          ref={inputRef}
          size="sm"
          variant="code"
          aria-label={meta.inputLabel}
          placeholder={meta.placeholder}
          value={value}
          readOnly={busy}
          aria-busy={busy || undefined}
          state={error === null ? undefined : "invalid"}
          spellCheck={false}
          autoComplete="off"
          xstyle={styles.input}
          onChange={(event) => {
            setValue(event.currentTarget.value);
            if (error !== null) setError(null);
          }}
          onKeyDown={(event) => {
            event.stopPropagation();

            if (event.nativeEvent.isComposing) return;

            if (event.key === "Escape") {
              event.preventDefault();
              if (!busy) onCancel();
            }

            if (event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          iconOnly
          icon="checkmark"
          aria-label={`Confirm ${meta.heading}`}
          loading={busy}
          onClick={() => void submit()}
        />
      </div>
      {error !== null && (
        <p role="alert" {...props(text.xs, intent.danger, styles.error)}>
          {error}
        </p>
      )}
    </div>
  );
}

const styles = create({
  bar: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    marginInline: space.s2,
    marginBlockEnd: space.s1,
    paddingBlock: space.s1,
    paddingInline: space.s1_5,
    borderRadius: radius.control,
    backgroundColor: role.fillTertiary,
    flexShrink: 0,
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
  },
  heading: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    color: role.contentSecondary,
    fontSize: type.fontXs,
    fontWeight: type.weightMedium,
    lineHeight: type.leadingXs,
    flexShrink: 0,
  },
  location: {
    flex: 1,
    minWidth: 0,
    color: role.contentTertiary,
    fontFamily: type.fontMono,
    fontSize: type.fontXs,
    lineHeight: type.leadingXs,
  },
  closeButton: {
    marginInlineStart: "auto",
  },
  inputRow: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
  },
  input: {
    flex: 1,
    minWidth: 0,
  },
  error: {
    margin: 0,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
  },
});
