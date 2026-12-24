import type { ChatsObservation, IdRun } from "@nyte-ai/sdk/server";
import { fileUrl, observationNotice } from "@nyte-ai/sdk/view";
import type { ObservedLine } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, role } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { disclosureStyles } from "../shared/disclosure.stylex.ts";
import { useFileOpener } from "../shared/open-file-context.ts";
import type { OpenFile } from "../shared/open-file-context.ts";
import { useTranscriptScope } from "./transcript-context.ts";

const styles = create({
  head: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.s2,
    minWidth: 0,
  },
  summary: { minWidth: 0, textAlign: "start", overflowWrap: "anywhere" },
  sent: { color: role.contentTertiary },
  note: { margin: 0, paddingBlock: space.s0_5, overflowWrap: "anywhere" },
  list: {
    display: "flex",
    flexDirection: "column",
    margin: 0,
    paddingBlock: space.s0_5,
    paddingInline: 0,
    listStyle: "none",
  },
  finding: { paddingBlock: space.s0_5, overflowWrap: "anywhere", userSelect: "text" },
  place: { color: role.contentPrimary },
  placeLink: {
    cursor: appearance.cursorInteractive,
    textDecorationLine: {
      default: "none",
      ":hover": { [media.hover]: "underline" },
    },
  },
});

function Finding({
  found,
  cwd,
  open,
}: {
  readonly found: ObservedLine;
  readonly cwd: string | undefined;
  readonly open: OpenFile | undefined;
}): ReactElement {
  const href = fileUrl(found.path, cwd);

  return (
    <li {...props(styles.finding)}>
      {href === undefined || open === undefined ? (
        <span {...props(styles.place)}>{found.place}</span>
      ) : (
        <a
          href={href}
          onClick={(event) => {
            event.preventDefault();
            open(found.path, { start: found.line, end: found.line });
          }}
          {...props(styles.place, styles.placeLink, focus.ring)}
        >
          {found.place}
        </a>
      )}{" "}
      {found.message}
    </li>
  );
}

export function TurnObservation({
  run,
  observation,
  cwd,
}: {
  readonly run: IdRun;
  readonly observation: ChatsObservation | undefined;
  readonly cwd: string | undefined;
}): ReactElement | null {
  const send = useTranscriptScope()?.sendObservation;
  const open = useFileOpener();
  const [sending, setSending] = useState(false);
  const notice = observationNotice(observation);

  if (send === undefined || notice === undefined) return null;

  const sendFindings = async (): Promise<void> => {
    setSending(true);

    try {
      await send(run);
    } catch (cause: unknown) {
      toast.add({
        type: "error",
        title: "Couldn't send the findings",
        description: errorMessage(cause),
      });
    }

    setSending(false);
  };

  return (
    <Collapsible.Root xstyle={disclosureStyles.root}>
      <div {...props(styles.head)}>
        <Collapsible.Trigger xstyle={[disclosureStyles.toggle, styles.summary]}>
          {notice.summary}
          <Collapsible.Chevron />
        </Collapsible.Trigger>
        {notice.sent ? (
          <span role="status" {...props(styles.sent)}>
            Sent to agent
          </span>
        ) : (
          <Button variant="ghost" loading={sending} onClick={() => void sendFindings()}>
            Send to Agent
          </Button>
        )}
      </div>
      <Collapsible.Panel xstyle={disclosureStyles.body}>
        <p {...props(styles.note)}>{notice.checked}</p>
        {notice.compared !== undefined && <p {...props(styles.note)}>{notice.compared}</p>}
        <ul {...props(styles.list)}>
          {notice.findings.map((found) => (
            <Finding key={found.key} found={found} cwd={cwd} open={open} />
          ))}
        </ul>
        {notice.more !== undefined && <p {...props(styles.note)}>{notice.more}</p>}
        {notice.unchecked.map((left) => (
          <p key={left} {...props(styles.note)}>
            Not checked: {left}
          </p>
        ))}
        {notice.declared !== undefined && <p {...props(styles.note)}>{notice.declared}</p>}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
