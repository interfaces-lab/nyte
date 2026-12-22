import type { Connection } from "@nyte-ai/sdk/connect";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import type { ConfirmHandle } from "@nyte-ai/ui/alert-dialog";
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
import { confirmations } from "../lib/confirmations.ts";
import { baseName } from "./format.ts";
import { moveEntry } from "./move-entry.ts";
import type { MovedEntry } from "./move-entry.ts";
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

export interface ExplorerDeleteTarget {
  readonly path: string;
  readonly entryKind: "file" | "folder";
}

export function stripTrailingSlash(path: string): string {
  return path.replace(/\/+$/u, "");
}

export function parentDirectory(path: string): string {
  const clean = stripTrailingSlash(path);
  const slash = clean.lastIndexOf("/");

  return slash <= 0 ? "" : clean.slice(0, slash);
}

function joinRelativePath(directory: string, name: string): string {
  const base = stripTrailingSlash(directory);

  return base.length === 0 ? name : `${base}/${name}`;
}

export function joinAbsolutePath(folder: string, relative: string): string {
  const root = stripTrailingSlash(folder);
  const clean = stripTrailingSlash(relative);

  return clean.length === 0 ? root : `${root}/${clean}`;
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
  onCancel,
  onComplete,
}: {
  readonly prompt: ExplorerPrompt;
  readonly connection: Connection;
  readonly folder: string;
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

    const cleaned = meta.entryKind === "folder" ? value.trim().replace(/\/+$/u, "") : value.trim();

    if (cleaned.length === 0) {
      setError(meta.entryKind === "file" ? "Enter a file name." : "Enter a folder name.");
      inputRef.current?.focus();

      return;
    }

    const targetPath = joinRelativePath(meta.directory, cleaned);

    if (prompt.kind === "rename" && targetPath === stripTrailingSlash(prompt.sourcePath)) {
      onCancel();

      return;
    }

    setBusy(true);
    setError(null);

    try {
      switch (prompt.kind) {
        case "create-file":
          await connection.call("files.write", {
            folder,
            path: targetPath,
            text: "",
            expect: "absent",
          });
          onComplete({ kind: "created-file", path: targetPath });

          return;
        case "create-folder":
          await connection.call("files.mkdir", { folder, path: targetPath });
          onComplete({ kind: "created-folder", path: targetPath });

          return;
        case "rename": {
          const from = stripTrailingSlash(prompt.sourcePath);

          const moved = await moveEntry(connection, folder, {
            from,
            to: targetPath,
            entryKind: prompt.entryKind,
          });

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

export async function deleteEntry(
  connection: Connection,
  folder: string,
  target: ExplorerDeleteTarget,
  onDeleted: (path: string) => void,
): Promise<void> {
  const path = stripTrailingSlash(target.path);

  try {
    await connection.call("files.remove", { folder, paths: [path] });
  } catch (cause: unknown) {
    toast.add({
      type: "error",
      title: `Couldn’t delete ${baseName(path)}`,
      description: errorMessage(cause),
    });

    return;
  }
  onDeleted(path);
}

export function ExplorerDeleteDialog({
  handle,
  connection,
  folder,
  onDeleted,
}: {
  readonly handle: ConfirmHandle<ExplorerDeleteTarget>;
  readonly connection: Connection;
  readonly folder: string;
  readonly onDeleted: (path: string) => void;
}): ReactElement {
  return (
    <ConfirmDialog handle={handle} onDontAskAgain={() => confirmations.deleteFile.set(false)}>
      {(target) => {
        const path = stripTrailingSlash(target.path);
        const name = baseName(path);

        return {
          title: `Delete ${name}?`,
          description:
            target.entryKind === "folder"
              ? `Move “${path}” and its contents to the Trash?`
              : `Move “${path}” to the Trash?`,
          confirmLabel: "Delete",
          onConfirm: () => {
            handle.close();
            void deleteEntry(connection, folder, target, onDeleted);
          },
        };
      }}
    </ConfirmDialog>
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
