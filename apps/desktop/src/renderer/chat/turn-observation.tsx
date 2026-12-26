import type { ChatsObservation } from "@nyte-ai/sdk/server";
import { fileUrl, observationNotice, uncheckedLine } from "@nyte-ai/sdk/view";
import type { ObservedLine } from "@nyte-ai/sdk/view";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Marker } from "@nyte-ai/ui/marker";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { disclosureStyles } from "../shared/disclosure.stylex.ts";
import { useFileOpener } from "../shared/open-file-context.ts";
import type { OpenFile } from "../shared/open-file-context.ts";
import { transcriptStyles } from "./transcript.stylex.ts";

const styles = create({
  summary: { minWidth: 0, textAlign: "start", overflowWrap: "anywhere" },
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
  observation,
  latest,
  cwd,
}: {
  readonly observation: ChatsObservation | undefined;
  readonly latest: boolean;
  readonly cwd: string | undefined;
}): ReactElement | null {
  const open = useFileOpener();
  const notice = observationNotice(observation);

  if (notice === undefined) {
    const unchecked = latest ? uncheckedLine(observation) : undefined;

    return unchecked === undefined ? null : (
      <Marker {...props(transcriptStyles.statusMarker)}>{unchecked}</Marker>
    );
  }

  return (
    <Collapsible.Root xstyle={disclosureStyles.root}>
      <Collapsible.Trigger xstyle={[disclosureStyles.toggle, styles.summary]}>
        {notice.summary}
        <Collapsible.Chevron />
      </Collapsible.Trigger>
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
