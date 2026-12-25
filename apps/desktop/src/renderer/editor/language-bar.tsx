import type { Connection } from "@nyte-ai/sdk/connect";
import type { LanguageStatus } from "@nyte-ai/sdk/server";
import { Banner } from "@nyte-ai/ui/banner";
import { Button } from "@nyte-ai/ui/button";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { servedLanguage } from "../language/languages.ts";
import { requestDocumentSymbols } from "../language/lsp-navigation.ts";

const STARTING_POLL_MS = 1500;

export function LanguageBar(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
}): ReactElement | null {
  const { connection, folder, path } = input;
  const language = servedLanguage(path);
  const [dismissed, setDismissed] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState<LanguageStatus>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- asks the server how the file's language server is doing, again while it starts
  useEffect(() => {
    if (language === undefined) return undefined;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const ask = (): void => {
      connection
        .call("language.status", { folder, path }, { signal: stop.signal })
        .then(({ servers }) => {
          setWaiting(
            servers.find((server) => server.state === "missing" || server.state === "failed"),
          );

          if (servers.some((server) => server.state === "starting")) {
            timer = setTimeout(ask, STARTING_POLL_MS);
          }
        })
        .catch(() => undefined);
    };

    ask();

    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [connection, folder, path, language, attempt]);

  if (waiting === undefined) return null;
  const notice = `${waiting.name}:${waiting.state}`;

  if (notice === dismissed) return null;
  const message = waiting.message ?? "";

  return (
    <Banner
      icon="circle-info"
      action={
        waiting.state === "failed" && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void requestDocumentSymbols({ connection, folder, path })
                .catch(() => undefined)
                .finally(() => setAttempt((count) => count + 1))
            }
          >
            Try Again
          </Button>
        )
      }
      onDismiss={() => setDismissed(notice)}
    >
      {waiting.state === "missing"
        ? `${String(language)} code intelligence needs a language server: ${message}.`
        : `${waiting.name} stopped. ${message}`}
    </Banner>
  );
}
