import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { Params, Result } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { mergeText } from "./merge-text.ts";

/** A window's text, and what of it is the server's. */
export interface UnsavedText {
  readonly text: string;
  readonly id?: string | undefined;
  readonly base?: string | undefined;
  readonly disk?: string | undefined;
  readonly held?: string | undefined;
  readonly server?: string | undefined;
  readonly kept?: string | undefined;
}

type Latest = Pick<Result<"documents.read">, "text" | "disk"> & {
  readonly id?: string | undefined;
  readonly dirty?: boolean | undefined;
  readonly restored?: readonly string[] | undefined;
  readonly version?: number | undefined;
  readonly kept?: string | undefined;
};

interface RejoinedText {
  readonly text: string;
  readonly base?: string | undefined;
  readonly restores?: string | undefined;
  readonly both: boolean;
}

function textName(text: string): string {
  let [high, low] = [0xde_ad_be_ef, 0x41_c6_ce_57];

  for (let at = 0; at < text.length; at += 1) {
    const unit = text.charCodeAt(at);

    high = Math.imul(high ^ unit, 2_654_435_761);
    low = Math.imul(low ^ unit, 1_597_334_677);
  }

  return [text.length, high >>> 0, low >>> 0].map((part) => part.toString(36)).join("-");
}

/** Names the texts that a server was given. */
export function serverTexts(state: ConnectionState): string | undefined {
  return state.kind === "open" ? (state.server.unsaved_id ?? state.server.started_at) : undefined;
}

/** What goes along with a text that a server is given again, as far as it knows what that is. */
export function alongWith(
  connection: Pick<Connection, "supports">,
  { base, restores }: Pick<RejoinedText, "base" | "restores">,
): Pick<Params<"documents.change">, "base" | "restores"> {
  return {
    ...(base !== undefined && takesBase(connection) && { base }),
    ...(restores !== undefined &&
      connection.supports("documents.change", "restores") && { restores }),
  };
}

export function takesBase(connection: Pick<Connection, "supports">): boolean {
  return connection.supports("documents.change", "base");
}

interface Now {
  readonly server: string | undefined;
  readonly takesBase: boolean;
  readonly live: boolean;
}

function typeOn(unsaved: UnsavedText, held: string, latest: Latest, now: Now): RejoinedText {
  const { text: mine } = unsaved;
  const theirs = latest.text;

  if (mine === theirs || mine === held) return { text: theirs, both: false };
  if (theirs === held) return { text: mine, both: false };
  const merged = mergeText(held, mine, theirs);

  if (merged.clashes && now.takesBase && latest.dirty !== true && held === unsaved.base) {
    return { text: mine, base: held, both: false };
  }

  return now.live
    ? { text: merged.mine, both: false }
    : { text: merged.both, both: merged.clashes };
}

function giveAgain(unsaved: UnsavedText, latest: Latest, now: Now): RejoinedText {
  const { text: mine, held } = unsaved;
  const theirs = latest.text;
  const clean = latest.dirty !== true;
  const base = unsaved.base ?? (clean && latest.disk === unsaved.disk ? theirs : undefined);

  if (mine === theirs || mine === base) return { text: theirs, both: false };
  if (theirs === base || theirs === held) return { text: mine, both: false };
  if (clean && now.takesBase) return { text: mine, base: base ?? "", both: false };
  const again =
    held === undefined || held === base ? undefined : mergeText(base ?? "", held, theirs);
  const merged = mergeText(held ?? base ?? "", mine, again?.both ?? theirs);

  return { text: merged.both, both: merged.clashes || again?.clashes === true };
}

/** Joins a window's text with the document that a server has now. */
export function rejoinText(unsaved: UnsavedText, latest: Latest, now: Now): RejoinedText {
  const { held, server } = unsaved;

  if (held === undefined) return giveAgain(unsaved, latest, now);
  const name = textName(held);
  const sameServer = now.live || (server !== undefined && server === now.server);

  if (
    sameServer &&
    unsaved.id !== undefined &&
    latest.id !== undefined &&
    unsaved.id !== latest.id
  ) {
    if (unsaved.text === held) return { text: latest.text, both: false };
    const given = giveAgain(unsaved, latest, now);

    return { ...given, both: given.base === undefined && given.text !== latest.text };
  }
  const hasIt = sameServer || latest.restored?.includes(name) === true;

  if (hasIt) return typeOn(unsaved, held, latest, now);
  const crashedToLastStop =
    unsaved.kept !== undefined && unsaved.kept === latest.kept && latest.version === 1;

  if (crashedToLastStop) return { text: unsaved.text, restores: name, both: false };

  return { ...giveAgain(unsaved, latest, now), restores: name };
}

export function tellBothStay(path: string): void {
  toast.add({
    title: `Check your changes in ${path.split("/").at(-1) ?? path}`,
    description:
      "The same lines were changed here and elsewhere while the server was away. The text has both versions.",
    timeout: 0,
  });
}
