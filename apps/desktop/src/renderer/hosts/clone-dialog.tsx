import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Input } from "@nyte-ai/ui/input";
import { Loader } from "@nyte-ai/ui/loader";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { childFolder } from "./folder-dialog.tsx";
import { hostStyles as styles } from "./hosts.stylex.ts";

export interface CloneInput {
  readonly url: string;
  readonly path: string;
}

export type RunClone = (
  input: CloneInput,
  step: (said: string) => void,
  signal: AbortSignal,
) => Promise<void>;

/** The name git gives the folder of a clone. */
export function repositoryName(url: string): string {
  return /(?<name>[^/:]+?)(?:\.git)?\/*$/u.exec(url.trim())?.groups?.["name"] ?? "";
}

export function cloneHere(connection: Connection): RunClone {
  return async (input, step, signal) => {
    const id = `workspace_${crypto.randomUUID()}` as const;

    for await (const { phase, percent } of connection.watch(
      "workspaces.clone",
      { id, ...input },
      { signal },
    )) {
      step(percent === undefined ? phase : `${phase} ${String(percent)}%`);
    }
  };
}

export function CloneDialog({
  title = "Clone a Repository",
  description,
  url: known,
  into,
  path: suggested,
  confirmLabel = "Clone Repository",
  clone,
  onCloned,
  onClose,
}: {
  readonly title?: string;
  readonly description?: string;
  /** The repository to clone. The dialog asks for it when left out. */
  readonly url?: string;
  /** The folder a clone goes in when its path isn't given. */
  readonly into?: string | undefined;
  readonly path?: string;
  readonly confirmLabel?: string;
  readonly clone: RunClone;
  readonly onCloned: (path: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const id = useId();
  const [typedUrl, setUrl] = useState("");
  const [typedPath, setPath] = useState(suggested);
  const [said, setSaid] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const running = useRef<AbortController>(undefined);
  const url = known ?? typedUrl.trim();
  const name = repositoryName(url);
  const path = typedPath ?? (into === undefined || name === "" ? "" : childFolder(into, name));

  useMountEffect(() => () => running.current?.abort());

  const run = useMutation({
    mutationFn: async (input: CloneInput) => {
      running.current = new AbortController();
      await clone(input, setSaid, running.current.signal);
    },
    onSuccess: (_done, input) => {
      onClose();
      onCloned(input.path);
    },
    onError: (cause) => setFailure(errorMessage(cause)),
  });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Popup aria-busy={run.isPending}>
        <Dialog.Header>
          <Dialog.Title>{title}</Dialog.Title>
          {description !== undefined && <Dialog.Description>{description}</Dialog.Description>}
        </Dialog.Header>
        <form
          noValidate
          {...props(styles.form)}
          onSubmit={(event) => {
            event.preventDefault();
            if (run.isPending) return;
            setFailure(undefined);
            setSaid(undefined);
            run.mutate({ url, path: path.trim() });
          }}
        >
          {known === undefined && (
            <div {...props(styles.field)}>
              <label htmlFor={`${id}-url`} {...props(text.base, styles.label)}>
                Repository URL
              </label>
              <Input
                id={`${id}-url`}
                variant="quiet"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder="git@github.com:owner/project.git"
                value={typedUrl}
                disabled={run.isPending}
                onValueChange={setUrl}
              />
            </div>
          )}
          <div {...props(styles.field)}>
            <label htmlFor={`${id}-path`} {...props(text.base, styles.label)}>
              Folder
            </label>
            <Input
              id={`${id}-path`}
              variant="quiet"
              autoComplete="off"
              spellCheck={false}
              value={path}
              disabled={run.isPending}
              onValueChange={setPath}
            />
          </div>
          {run.isPending && (
            <div role="status" {...props(text.base, styles.waiting)}>
              <Loader />
              {said ?? "Cloning…"}
            </div>
          )}
          {failure !== undefined && (
            <p role="alert" {...props(text.base, intent.danger, styles.error)}>
              {failure}
            </p>
          )}
          <Dialog.Footer>
            <Dialog.Close render={<Button>Cancel</Button>} />
            <Button
              type="submit"
              variant="solid"
              tone="primary"
              loading={run.isPending}
              disabled={url === "" || !path.trim().startsWith("/")}
            >
              {confirmLabel}
            </Button>
          </Dialog.Footer>
        </form>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
