import type { Connection } from "@nyte-ai/sdk/connect";
import { first } from "@nyte-ai/sdk/server";
import type { BrowserWindow, MessageBoxOptions } from "electron";
import { dialog } from "electron";
import { losesWork, quitSentence, workSentence } from "../shared/server-work.ts";

export type ServerInterruption = "update" | "restart" | "stop" | "quit";

const ANSWER_MS = 3000;

const STAYS_OFF = "Agents wait until you start it again or reopen Nyte.";

const QUESTIONS: Readonly<
  Record<ServerInterruption, { readonly message: string; readonly confirm: string }>
> = {
  update: { message: "Update the Nyte server?", confirm: "Update Server" },
  restart: { message: "Restart the Nyte server?", confirm: "Restart Server" },
  stop: { message: "Stop the Nyte server?", confirm: "Stop Server" },
  quit: { message: "Quit Nyte?", confirm: "Quit Nyte" },
};

/** Resolves to undefined for a quit that interrupts nothing, as far as the server can say. */
export async function writeServerQuestion(
  interruption: ServerInterruption,
  connection: Pick<Connection, "call" | "watch"> | undefined,
): Promise<MessageBoxOptions | undefined> {
  const signal = AbortSignal.timeout(ANSWER_MS);
  const [work, providers] = await Promise.all([
    connection?.call("server.work", {}, { signal }).catch(() => undefined),
    connection === undefined
      ? []
      : first(connection, "models.watch", {}, { signal }).then(
          (models) => models.providers,
          () => [],
        ),
  ]);
  const { message, confirm } = QUESTIONS[interruption];
  const safe = work !== undefined && !losesWork(work);
  const providerName = (id: string) => providers.find((each) => each.id === id)?.name ?? id;
  const quits = interruption === "quit";
  const costs = quits ? work && quitSentence(work, providerName) : workSentence(work, providerName);

  if (costs === undefined || costs === "") return undefined;

  return {
    type: safe ? "question" : "warning",
    message,
    detail: interruption === "stop" ? `${costs} ${STAYS_OFF}` : costs,
    buttons: [confirm, "Cancel"],
    defaultId: safe ? 0 : 1,
    cancelId: 1,
    noLink: true,
  };
}

export function serverQuestion(connection: () => Connection | undefined) {
  let asking = false;

  return async (
    interruption: ServerInterruption,
    window: BrowserWindow | null,
  ): Promise<boolean> => {
    if (asking) return false;
    asking = true;

    try {
      const question = await writeServerQuestion(interruption, connection());

      if (question === undefined) return true;
      const { response } =
        window === null || window.isDestroyed()
          ? await dialog.showMessageBox(question)
          : await dialog.showMessageBox(window, question);

      return response === 0;
    } finally {
      asking = false;
    }
  };
}
