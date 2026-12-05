import { canvas } from "@nyte-ai/plugin/canvas/schema";
import { branchSummary, compaction, isPart, text } from "@nyte-ai/plugin/client";
import type { Message, UserContent } from "@nyte-ai/sdk";
import type { TranscriptRow, UserDelivery } from "./transcript.ts";

type UserMessage = Extract<Message, { kind: "user" }>;

const messageRows = new WeakMap<Message, TranscriptRow>();

const parentRows = new WeakMap<Message, TranscriptRow>();

/** The row a message draws, made once per message so an unchanged message keeps its row. In a `subagent` chat the person's messages are its parent agent's. */
export function messageRow(message: Message, subagent: boolean): TranscriptRow | undefined {
  const fromParent = subagent && message.kind === "user" && message.source.kind === "user";
  const rows = fromParent ? parentRows : messageRows;
  const known = rows.get(message);

  if (known !== undefined) return known;
  const row = fromParent ? parentRow(message) : newMessageRow(message);

  if (row !== undefined) rows.set(message, row);

  return row;
}

function parentRow(message: Message): TranscriptRow | undefined {
  if (message.kind !== "user") return undefined;

  return { kind: "parent", id: `submission:${message.id}`, text: contentText(message.content) };
}

function newMessageRow(message: Message): TranscriptRow | undefined {
  if (message.kind === "user") return userRow(message);

  if (isPart(message, text)) {
    return {
      kind: "answer",
      id: message.id,
      text: message.state.markdown,
      streaming: message.status.kind === "live",
    };
  }

  if (isPart(message, canvas)) {
    return { kind: "canvas", id: message.id, part: message.part, ...message.state };
  }

  if (isPart(message, branchSummary)) {
    return { kind: "summary", id: message.id, text: message.state.markdown };
  }

  if (isPart(message, compaction)) {
    return { kind: "marker", id: message.id, text: "Earlier context summarized" };
  }

  return undefined;
}

function userRow(message: UserMessage): TranscriptRow {
  const id = `submission:${message.id}`;

  switch (message.source.kind) {
    case "child":
      return {
        kind: "relayed",
        id,
        from: { kind: "subagent", session: message.source.session },
        text: contentText(message.content),
      };
    case "job":
      return {
        kind: "relayed",
        id,
        from: { kind: "job", job: message.source.job },
        text: contentText(message.content),
      };
    default:
      return {
        kind: "user",
        id,
        message: message.id,
        content: message.content,
        delivery: userDelivery(message.status),
      };
  }
}

function userDelivery(status: UserMessage["status"]): UserDelivery {
  switch (status.kind) {
    case "landed":
      return { kind: "sent" };
    case "unsent":
      return status.retrying === null
        ? { kind: "sending" }
        : { kind: "retrying", reason: status.retrying.reason };
    case "pending":
      return pendingDelivery(status.schedule);
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

function pendingDelivery(
  schedule: Extract<UserMessage["status"], { kind: "pending" }>["schedule"],
): UserDelivery {
  switch (schedule.kind) {
    case "joined":
    case "attached":
      return { kind: "joining" };
    case "next-turn":
      return { kind: "queued" };
    case "deciding":
      return { kind: "sending" };
    default: {
      const exhaustive: never = schedule;

      return exhaustive;
    }
  }
}

function contentText(content: UserContent): string {
  if (typeof content === "string") return content;

  return content.flatMap((part) => (part.kind === "file" ? [] : [partText(part)])).join("\n\n");
}

/** The words a part of a message stands for: its text, a `/skill` or an `@path`. */
export function partText(
  part: Exclude<Exclude<UserContent, string>[number], { kind: "file" }>,
): string {
  switch (part.kind) {
    case "text":
    case "excerpt":
      return part.text;
    case "skill":
      return `/${part.name}`;
    case "reference":
      return `@${part.path}`;
    default: {
      const exhaustive: never = part;

      return exhaustive;
    }
  }
}
