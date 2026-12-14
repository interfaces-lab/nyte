import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { actionFailureMessage, refusedMessage } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Input } from "@nyte-ai/ui/input";
import { intent } from "@nyte-ai/ui/surface-theme";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useMutation } from "../lib/use-mutation.ts";
import { contextBarStyles as styles } from "./context-bar.stylex.ts";

export function NewBranchDialog({
  connection,
  folder,
  onClose,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly onClose: () => void;
}): ReactElement {
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<{ text: string; detail?: string } | undefined>();
  const id = useId();
  const trimmed = name.trim();

  const create = useMutation({
    mutationFn: (branch: string) => connection.call("git.branch", { folder, name: branch }),
    onSuccess: onClose,
    onError: (error, branch) =>
      setFailure(refusedMessage(error, `Creating ${branch}`) ?? actionFailureMessage(error)),
  });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !create.isPending && onClose()}>
      <Dialog.Popup xstyle={styles.dialog} aria-busy={create.isPending}>
        <form
          noValidate
          {...props(styles.dialogBody)}
          onSubmit={(event) => {
            event.preventDefault();
            setFailure(undefined);

            if (!create.isPending) create.mutate(trimmed);
          }}
        >
          <Dialog.Title>New Branch</Dialog.Title>
          <div {...props(styles.dialogField)}>
            <label htmlFor={`${id}-name`} {...props(text.base, styles.dialogLabel)}>
              Name
            </label>
            <Input
              id={`${id}-name`}
              variant="quiet"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="feature/name"
              value={name}
              onValueChange={setName}
            />
            <p {...props(text.sm, styles.dialogHint)}>
              Starts from the current commit and switches to it. Uncommitted changes come along.
            </p>
          </div>
          {failure !== undefined && (
            <p role="alert" {...props(text.base, intent.danger, styles.dialogError)}>
              {failure.detail === undefined ? failure.text : `${failure.text} ${failure.detail}`}
            </p>
          )}
          <div {...props(styles.dialogFooter)}>
            <Dialog.Close render={<Button disabled={create.isPending}>Cancel</Button>} />
            <Button
              type="submit"
              variant="solid"
              tone="primary"
              loading={create.isPending}
              disabled={trimmed === ""}
            >
              Create Branch
            </Button>
          </div>
        </form>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
