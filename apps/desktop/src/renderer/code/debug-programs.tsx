import type { DebugSession } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { adapterFor } from "./breakpoints.ts";
import { buildLabel, programLabel, sessionLabel } from "./debug-text.ts";
import type { Debugger, DebuggerState } from "./debugger.ts";
import { baseName } from "./format.ts";
import { debugStyles as styles } from "./debug-panel.stylex.ts";
import { DebugSection as Section } from "./debug-section.tsx";
import { focusPanelAround } from "./keep-focus.ts";

export function Programs({
  debug,
  state,
}: {
  readonly debug: Debugger;
  readonly state: DebuggerState;
}): ReactElement | null {
  const shown = state.shown?.program.id;
  const others = state.sessions.filter((session) => session.id !== shown);

  if (others.length === 0) return null;

  return (
    <Section title={shown === undefined ? "Programs" : "Other programs"}>
      <div role="group" aria-label="Programs under the debugger" {...props(styles.list)}>
        {others.map((session) => (
          <ProgramRow key={session.id} debug={debug} state={state} session={session} />
        ))}
      </div>
    </Section>
  );
}

function ProgramRow({
  debug,
  state,
  session,
}: {
  readonly debug: Debugger;
  readonly state: DebuggerState;
  readonly session: DebugSession;
}): ReactElement {
  const label = programLabel(session, undefined, state.titles);
  const now = sessionLabel(session);

  return (
    <Row interactive title={`${label}. ${now}`}>
      <Row.Primary
        aria-label={`Open ${label}: ${now}`}
        onClick={(event) => {
          debug.open(session);
          focusPanelAround(event.currentTarget);
        }}
      >
        <Row.Leading>
          <Icon name={session.chat === undefined ? "bug" : "bubble"} size="xs" />
        </Row.Leading>
        <Row.Body>
          <span {...props(text.sm, truncate)}>{label}</span>
          <span {...props(text.sm, styles.quiet, truncate)}>{now}</span>
        </Row.Body>
      </Row.Primary>
    </Row>
  );
}

export function MissingAdapter({
  debug,
  state,
  activePath,
}: {
  readonly debug: Debugger;
  readonly state: DebuggerState;
  readonly activePath: string | null;
}): ReactElement | null {
  const { launching, installing, installFailed, adapters } = state;
  const named =
    launching?.missing ??
    (activePath === null ? undefined : adapterFor(adapters, activePath)?.name);
  const row = adapters?.find((held) => held.name === named);

  if (row === undefined || row.state === "ready") return null;
  const build = buildLabel(row);
  const failed = installFailed?.adapter === row.name ? installFailed.why : undefined;

  return (
    <div
      role="group"
      aria-label={`Install ${row.name}`}
      {...props(styles.missing, hairline.blockEnd)}
    >
      <p {...props(text.sm, styles.missingText)}>
        Debugging {baseName(launching?.target.path ?? activePath ?? "")} takes {row.name}, which is
        not installed. {build === null ? "" : build.detail}
      </p>
      {build === null ? (
        <code {...props(text.sm, styles.code)}>{row.message}</code>
      ) : (
        <Button
          size="sm"
          variant="outline"
          loading={installing === row.name}
          onClick={() => void debug.install(row.name)}
        >
          {build.action}
        </Button>
      )}
      {failed !== undefined && (
        <p role="alert" {...props(intent.danger, text.sm, styles.missingText, styles.bad)}>
          Couldn’t install {row.name}: {failed}
        </p>
      )}
    </div>
  );
}
