import { intent } from "@nyte-ai/ui/surface-theme";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import { useMutation } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import type { WorkspaceId } from "@nyte-ai/sdk";
import { jobTaskState, taskLabel } from "@nyte-ai/plugin/client/presentation";
import { ADD_TO_CHAT_LABEL } from "../references/add-to-chat.ts";
import { errorMessage } from "../contract/errors.ts";
import { Icon } from "@nyte-ai/ui/icon";
import { Button } from "@nyte-ai/ui/button";
import { connection } from "../data/connection.ts";
import { jobsWatch } from "../data/watches.ts";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import type { WorkbenchTabId } from "../workbench/model.ts";
import { nyte } from "../contract/nyte.ts";
import {
  addTerminalToChat,
  mountTerminal,
  subscribeTerminalSelection,
  terminalHasSelection,
} from "./terminal-runtime";
import { getTerminal, terminalActions, useTerminalRuntime } from "./terminal-store";
import type { TerminalTab } from "./terminal-store";
import { terminalStyles } from "./terminal.stylex";

const chatStyles = create({
  action: {
    position: "absolute",
    insetBlockStart: space.s2,
    insetInlineEnd: space.s3,
    zIndex: 1,
  },
});

function AddSelectionToChat({ id }: { readonly id: string }): ReactElement | null {
  const subscribe = (listener: () => void) => subscribeTerminalSelection(id, listener);

  const selected = useSyncExternalStore(subscribe, () => terminalHasSelection(id));

  if (!selected) return null;

  return (
    <span {...props(chatStyles.action)}>
      <Button
        variant="outline"
        size="sm"
        icon="paperclip"
        aria-keyshortcuts={nyte.platform === "darwin" ? "Meta+Shift+L" : "Control+Shift+L"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => addTerminalToChat(id)}
      >
        {ADD_TO_CHAT_LABEL}
      </Button>
    </span>
  );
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
        {tab.state.kind === "running" && (
          <Button variant="outline" loading={stopping} onClick={stop}>
            Stop Command
          </Button>
        )}
      </Notice>
    );
  }

  switch (tab.state.kind) {
    case "starting":
    case "running":
    case "lost":
      return null;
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

export function TerminalPanel({
  tabId,
  workspacePath,
  visible,
}: {
  readonly tabId: WorkbenchTabId;
  readonly workspacePath: string | null;
  readonly visible: boolean;
}): ReactElement {
  const tab = useTerminalRuntime().get(tabId);

  useMountEffect(() => {
    if (getTerminal(tabId) === undefined) {
      void terminalActions.restore({ id: tabId, workspacePath });
    }
  });

  const cancellation = useMutation({
    mutationFn: (current: TerminalTab) => {
      if (current.kind !== "job") throw new Error("Only agent commands can be stopped here");

      return connection().workspace(current.workspace).job(current.jobId).stop();
    },
  });

  const [error, setError] = useState<string>();

  const restart = (current: TerminalTab): void => {
    setError(undefined);
    void terminalActions
      .restart({ id: current.id, workspacePath })
      .then(undefined, (cause: unknown) => setError(errorMessage(cause)));
  };

  return (
    <section aria-label="Terminal" {...props(terminalStyles.root)}>
      {tab?.kind === "job" && <JobSync key={tab.workspace} workspace={tab.workspace} />}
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
            <AddSelectionToChat id={tab.id} />
          </div>
        </div>
      )}
      {cancellation.isSuccess && cancellation.data.kind === "missing" && (
        <Notice>The host no longer has this job.</Notice>
      )}
      {cancellation.isError && <Notice alert>{errorMessage(cancellation.error)}</Notice>}
      {error !== undefined && <Notice alert>{error}</Notice>}
    </section>
  );
}

function JobSync({ workspace }: { readonly workspace: WorkspaceId }): null {
  useMountEffect(() => {
    const jobs = jobsWatch(workspace);

    const sync = (): void => {
      if (jobs.value !== undefined) terminalActions.syncJobs(workspace, jobs.value);
    };

    sync();

    return jobs.subscribe(sync);
  });

  return null;
}
