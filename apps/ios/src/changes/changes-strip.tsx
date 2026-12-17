import { html } from "react-strict-dom";
import type { ChatsCard, IdChat } from "@nyte-ai/sdk/server";
import { ActivityIcon } from "../ui/activity-icon.tsx";
import { Disclosure, Row } from "../ui/row.tsx";
import { textStyles } from "../ui/theme.ts";
import { changesHref } from "./changes-scope.ts";
import { DiffStat } from "./diff-stat.tsx";

/** A full-width transcript row with a run's change card, which opens that turn's Changed Files. */
export function ChangesStrip({ card, chat }: { card: ChatsCard; chat: IdChat }) {
  const { added, removed } = card;
  const count = card.files.length + (card.more ?? 0);
  const files = count === 1 ? "1 file changed" : `${String(count)} files changed`;

  return (
    <Row
      href={changesHref({
        chat,
        comparison:
          card.before === undefined || card.after === undefined
            ? undefined
            : { old: card.before, new: card.after },
      })}
      height="line"
      lane="menu"
      inset="composer"
      accessibilityLabel={`${files}, ${String(added)} added, ${String(removed)} removed`}
      leading={<ActivityIcon kind="changes" />}
      title={<html.span style={textStyles.cardButton}>{files}</html.span>}
      meta={<DiffStat added={added} removed={removed} />}
      trailing={<Disclosure />}
    />
  );
}
