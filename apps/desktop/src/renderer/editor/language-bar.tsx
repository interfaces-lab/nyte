import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import type { LanguageApi } from "./language-api.ts";
import { findLanguage } from "./language-types.ts";
import type { LanguageServerView } from "./language-types.ts";

const STARTING_POLL_MS = 1500;

type Waiting = Extract<LanguageServerView["state"], { readonly kind: "missing" | "failed" }>;

function waits(state: LanguageServerView["state"]): state is Waiting {
  return state.kind === "missing" || state.kind === "failed";
}

const styles = create({
  card: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    flexShrink: 0,
    marginBlockStart: space.s1_5,
    marginInline: space.s2,
    paddingBlock: space.s1_5,
    paddingInlineStart: space.s2_5,
    // oxlint-disable-next-line nyte-design/inset-holds-gap -- the trailing buttons carry their own inline padding, so their labels already sit further in than the gap
    paddingInlineEnd: space.s1_5,
    borderRadius: radius.control,
    backgroundColor: role.bgMuted,
    color: role.contentSecondary,
  },
  message: { flex: 1, minWidth: 0, textWrap: "pretty", overflowWrap: "anywhere" },
});

/**
 * Says above a file why it has no code intelligence: its language server isn't installed, or it
 * stopped. The old bar offered a download and folder trust, which the new server has no part of;
 * it names what to install instead, as `language.status` says.
 */
export function LanguageBar(input: {
  readonly path: string;
  readonly api: LanguageApi | undefined;
}) {
  const language = findLanguage(input.path);
  const [dismissed, setDismissed] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState<{
    readonly server: string;
    readonly state: Waiting;
  }>();

  const api = input.api;
  const path = input.path;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- asks the server how the file's language server is doing, again while it starts
  useEffect(() => {
    if (api === undefined || findLanguage(path) === null) return undefined;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const ask = (): void => {
      void api
        .status(path)
        .then((servers) => {
          if (!current) return;
          const found = servers.find((server) => waits(server.state));

          setWaiting(
            found === undefined || !waits(found.state)
              ? undefined
              : { server: found.server, state: found.state },
          );

          if (servers.some((server) => server.state.kind === "starting")) {
            timer = setTimeout(ask, STARTING_POLL_MS);
          }
        })
        .catch(() => undefined);
    };

    ask();

    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, path, attempt]);

  if (waiting === undefined || language === null || api === undefined) return null;
  const notice = `${waiting.server}:${waiting.state.kind}`;

  if (notice === dismissed) return null;

  return (
    <div role="status" {...props(text.sm, styles.card)}>
      <Icon name="circle-info" size="sm" />
      {waiting.state.kind === "missing" ? (
        <span {...props(styles.message)}>
          {language.label} code intelligence needs a language server: {waiting.state.hint}.
        </span>
      ) : (
        <>
          <span {...props(styles.message)}>
            {waiting.server} stopped. {waiting.state.reason}
          </span>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void api
                .symbols({ path })
                .catch(() => undefined)
                .finally(() => setAttempt((count) => count + 1))
            }
          >
            Try Again
          </Button>
        </>
      )}
      <Button
        size="xs"
        iconOnly
        icon="close"
        aria-label="Dismiss"
        onClick={() => setDismissed(notice)}
      />
    </div>
  );
}
