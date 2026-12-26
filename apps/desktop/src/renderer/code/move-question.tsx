import type { Connection } from "@nyte-ai/sdk/connect";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import type { ConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import type { ComponentProps, ReactElement } from "react";
import { baseName } from "./format.ts";
import { failedServers } from "./move-entry.ts";
import type { FailedServer, MoveEntry } from "./move-entry.ts";

interface Question {
  readonly moves: readonly MoveEntry[];
  readonly failed: readonly FailedServer[];
}

export interface MoveQuestion {
  readonly handle: ConfirmHandle<Question>;
  /**
   * The files to move without updating their imports, once the owner agreed to that where a language
   * server can't start. Undefined when nothing is to be moved.
   */
  readonly ask: (
    connection: Connection,
    folder: string,
    moves: readonly MoveEntry[],
  ) => Promise<ReadonlySet<string> | undefined>;
  readonly answer: (agreed: boolean) => void;
}

export function createMoveQuestion(): MoveQuestion {
  const handle = createConfirmHandle<Question>();
  let answer = (_agreed: boolean): void => undefined;

  return {
    handle,
    async ask(connection, folder, moves) {
      const failed = await failedServers(connection, folder, moves);

      if (failed.length === 0) return new Set();
      answer(false);
      const { promise, resolve } = Promise.withResolvers<boolean>();

      answer = resolve;
      handle.openWithPayload({ moves, failed });

      return (await promise) ? new Set(failed.flatMap(({ paths }) => paths)) : undefined;
    },
    answer: (agreed) => answer(agreed),
  };
}

function named(paths: readonly string[], many: string): string {
  return paths.length === 1 ? `“${baseName(paths[0] ?? "")}”` : `${String(paths.length)} ${many}`;
}

export function MoveDialog({
  question,
  finalFocus,
}: {
  readonly question: MoveQuestion;
  readonly finalFocus?: ComponentProps<typeof ConfirmDialog>["finalFocus"];
}): ReactElement {
  return (
    <ConfirmDialog
      handle={question.handle}
      finalFocus={finalFocus}
      onClose={() => question.answer(false)}
    >
      {({ moves, failed }) => ({
        title: `Move ${named(
          moves.map(({ from }) => from),
          "items",
        )} without updating imports?`,
        description: `Imports of ${named(
          failed.flatMap(({ paths }) => paths),
          "files",
        )} can’t be updated, because the language server can’t start. ${failed
          .map(({ name, message }) => `${name}: ${message}`)
          .join("; ")}`,
        confirmLabel: "Move Without Updating Imports",
        onConfirm: () => {
          question.answer(true);
          question.handle.close();
        },
      })}
    </ConfirmDialog>
  );
}
