import type { Connection } from "@nyte-ai/sdk/connect";
import { first } from "@nyte-ai/sdk/server";
import type { BrowserWindow, MessageBoxOptions } from "electron";
import { dialog } from "electron";
import { losesWork, workSentence } from "../shared/server-work.ts";

export type ServerInterruption = "update" | "restart" | "stop";

const ANSWER_MS = 3000;

const STAYS_OFF = "Agents wait until you start it again or reopen Nyte.";

const QUESTIONS: Readonly<
  Record<ServerInterruption, { readonly message: string; readonly confirm: string }>
> = {
  update: { message: "Update the Nyte server?", confirm: "Update Server" },
  restart: { message: "Restart the Nyte server?", confirm: "Restart Server" },
  stop: { message: "Stop the Nyte server?", confirm: "Stop Server" },
};

export async function writeServerQuestion(
  interruption: ServerInterruption,
  connection: Pick<Connection, "call" | "watch"> | undefined,
): Promise<MessageBoxOptions> {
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
  const costs = workSentence(work, (id) => providers.find((each) => each.id === id)?.name ?? id);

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
