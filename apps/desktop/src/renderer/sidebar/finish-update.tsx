import type { Connection } from "@nyte-ai/sdk/connect";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { toast } from "@nyte-ai/ui/toast";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ComponentProps, ReactElement } from "react";
import type { ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { finishSentence, readServerWork } from "../settings/server-work.ts";
import { waitsOnlyInFront } from "./server-update.ts";

const styles = create({ question: { overflowWrap: "anywhere" } });

/** Finish Now, from {@link useFinishUpdate}. */
export interface FinishUpdate {
  /** The button's label, which ends in an ellipsis when it asks first. */
  readonly label: string;
  /** It is reading what the restart stops, or restarting. */
  readonly busy: boolean;
  readonly press: () => void;
  /** The question. Render it whether or not the button shows, so it can close by itself. */
  readonly dialog: ReactElement;
}

/**
 * Finish Now: restarts the server on this app's build without waiting. It restarts at once when
 * the server only waits for the person to leave Nyte. Otherwise it asks first, naming what stops.
 * The question closes when the update stops waiting. `finalFocus` is where focus goes after it.
 */
export function useFinishUpdate({
  connection,
  update,
  providerName,
  finalFocus,
}: {
  readonly connection: Connection;
  readonly update: ShellServerUpdate | undefined;
  readonly providerName: (provider: string) => string;
  readonly finalFocus?: ComponentProps<typeof ConfirmDialog>["finalFocus"];
}): FinishUpdate {
  const [question, setQuestion] = useState({ open: false, sentence: "" });
  const [weighing, setWeighing] = useState(false);
  const on = update?.kind === "waiting" ? update.on : undefined;

  if (on === undefined && question.open) setQuestion({ ...question, open: false });

  const restart = useMutation({
    mutationFn: () => getShellBridge().restartServer(),
    onError: (cause) =>
      toast.add({ type: "error", title: `Couldn't finish the update: ${errorMessage(cause)}` }),
  });

  const atOnce = on !== undefined && waitsOnlyInFront(on);

  const press = (): void => {
    if (on === undefined) return;
    if (atOnce) {
      restart.mutate();

      return;
    }
    setWeighing(true);
    void readServerWork(connection).then((work) => {
      setWeighing(false);
      setQuestion({ open: true, sentence: finishSentence(work, on, providerName) });
    });
  };

  return {
    label: atOnce ? "Finish Now" : "Finish Now…",
    busy: restart.isPending || weighing,
    press,
    dialog: (
      <ConfirmDialog
        open={question.open}
        title="Finish the update now?"
        description={<span {...props(styles.question)}>{question.sentence}</span>}
        confirmLabel="Finish Now"
        finalFocus={finalFocus}
        onClose={() => setQuestion({ ...question, open: false })}
        onConfirm={() => {
          setQuestion({ ...question, open: false });
          restart.mutate();
        }}
      />
    ),
  };
}
