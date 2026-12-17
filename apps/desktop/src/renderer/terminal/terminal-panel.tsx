import { intent } from "@nyte-ai/ui/surface-theme";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { IdTerminal } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { Icon } from "@nyte-ai/ui/icon";
import { Button } from "@nyte-ai/ui/button";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useMutation } from "../lib/use-mutation.ts";
import { taskLabel } from "@nyte-ai/sdk/view";
import type { TerminalOwner, WorkbenchTabId } from "../workbench/model.ts";
import { focusTerminal, mountTerminal } from "./terminal-runtime.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { getTerminal, terminalActions, useTerminalRuntime } from "./terminal-store.ts";
import type { TerminalTab } from "./terminal-store.ts";
import type { TerminalHost } from "./terminal-host.ts";
import { terminalStyles } from "./terminal.stylex.ts";

function jobTaskState(state: Extract<TerminalTab, { readonly kind: "job" }>["state"]) {
  if (state.kind === "running") return "working";

  return state.exitCode !== null && state.exitCode > 0 ? "failed" : "done";
}

function Notice({
  alert = false,
  danger = alert,
  children,
}: {
  readonly alert?: boolean;
  readonly danger?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div
      role={alert ? "alert" : "status"}
      {...props(text.sm, danger && intent.danger, terminalStyles.state)}
    >
      {children}
    </div>
  );
}

function TerminalCanvas({
  id,
  visible,
}: {
  readonly id: string;
  readonly visible: boolean;
}): ReactElement {
  const attach = (element: HTMLDivElement | null) => {
    if (element === null) return;

    return mountTerminal(id, element, visible);
  };

  return <div ref={attach} {...props(terminalStyles.canvas)} />;
}

function TerminalStatus({
  tab,
  restart,
  stop,
  stopping,
}: {
  readonly tab: TerminalTab;
  readonly restart: () => void;
  readonly stop: () => void;
  readonly stopping: boolean;
}): ReactElement | null {
  if (tab.kind === "job") {
    if (tab.rendering.kind === "failed") {
      return (
        <Notice alert>
          <span>{tab.rendering.message}</span>
          <Button variant="outline" onClick={() => terminalActions.retryRender(tab.id)}>
            Try Again
          </Button>
        </Notice>
      );
    }

    const state = jobTaskState(tab.state);

    return (
      <Notice danger={state === "failed"}>
        <span>{taskLabel(state)}</span>
        {tab.state.kind === "running" && tab.stream.kind !== "failed" && (
          <Button variant="outline" loading={stopping} onClick={stop}>
            Stop Command
          </Button>
        )}
      </Notice>
    );
  }

  switch (tab.state.kind) {
    case "starting":
    case "lost":
      return null;
    case "running":
      return tab.size?.settled === true && !tab.size.yours ? (
        <Notice>
          <span>Sized for {tab.size.owner}</span>
          <Button variant="outline" onClick={() => terminalActions.claim(tab.id)}>
            Fit to Window
          </Button>
        </Notice>
      ) : null;
    case "failed":
      return (
        <Notice alert>
          <span>{tab.state.message}</span>
          <Button variant="outline" onClick={restart}>
            Try Again
          </Button>
        </Notice>
      );
    case "exited":
      return (
        <Notice>
          <span>
            {tab.state.exitCode === 0 || tab.state.exitCode === null
              ? "Shell exited"
              : `Shell exited with code ${String(tab.state.exitCode)}`}
          </span>
          <Button variant="outline" onClick={restart}>
            Restart Terminal
          </Button>
        </Notice>
      );
    default: {
      const _exhaustive: never = tab.state;

      return _exhaustive;
    }
  }
}

/**
 * A workbench tab's terminal, the old app's terminal panel: a shell the person opened in the
 * chat's folder, or a job an agent started, read-only with Stop. Both are server terminals,
 * followed over `/api/data` and typed into with `terminals.write`.
 */
export function TerminalPanel({
  tabId,
  terminal,
  owner,
  folder,
  host,
  visible,
}: {
  readonly tabId: WorkbenchTabId;
  readonly terminal: IdTerminal;
  readonly owner: TerminalOwner;
  readonly folder: string;
  readonly host: TerminalHost;
  readonly visible: boolean;
}): ReactElement {
  const tab = useTerminalRuntime().get(tabId);

  useMountEffect(() => {
    if (owner === "user" && getTerminal(tabId) === undefined) {
      void terminalActions.open({ id: tabId, host, terminal, folder });
    }
  });

  const [error, setError] = useState<string>();
  const [missing, setMissing] = useState(false);

  const cancellation = useMutation({
    mutationFn: async (current: TerminalTab) => {
      setError(undefined);
      setMissing(false);
      await host.connection.call("activity.act", { id: current.terminal, action: "stop" });
    },
    onError: (cause) => {
      if (
        cause instanceof ServerError &&
        (cause.code === "not_found" || cause.code === "conflict")
      ) {
        setMissing(true);
      } else setError(errorMessage(cause));
    },
  });

  const restart = (current: TerminalTab): void => {
    setError(undefined);
    void terminalActions.restart({ id: current.id, host, folder }).then(
      () => focusTerminal(current.id),
      (cause: unknown) => setError(errorMessage(cause)),
    );
  };

  return (
    <section aria-label="Terminal" {...props(terminalStyles.root)}>
      {tab === undefined ? (
        <div {...props(text.base, terminalStyles.empty)}>
          <Icon name="console" size="lg" />
          <span>Terminal unavailable.</span>
        </div>
      ) : (
        <div {...props(terminalStyles.body)}>
          <div {...props(terminalStyles.panel)}>
            <TerminalStatus
              tab={tab}
              stopping={cancellation.isPending}
              stop={() => cancellation.mutate(tab)}
              restart={() => restart(tab)}
            />
            {tab.kind === "job" && tab.stream.kind === "failed" && (
              <Notice alert>
                <span>{tab.stream.message}</span>
                <Button variant="outline" onClick={() => terminalActions.retryStream(tab.id)}>
                  Reconnect
                </Button>
              </Notice>
            )}
            {(tab.kind === "job"
              ? tab.rendering.kind !== "failed"
              : tab.state.kind !== "failed") && <TerminalCanvas id={tab.id} visible={visible} />}
          </div>
        </div>
      )}
      {missing && <Notice>The server no longer has this job.</Notice>}
      {error !== undefined && <Notice alert>{error}</Notice>}
    </section>
  );
}
