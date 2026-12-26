import type { Connection } from "@nyte-ai/sdk/connect";
import type { ImportsFailed, ImportsSession } from "@nyte-ai/sdk/server";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import { errorMessage } from "../../shared/error-message.ts";

export const DAY = 86_400_000;

export const RANGES = [7, 14, 30] as const;

export type Range = (typeof RANGES)[number];

const BATCH = 10;

/** Import reads only these two agents' sessions. */
export const AGENT_NAMES: ReadonlyMap<string, string> = new Map([
  ["claude-code", "Claude Code"],
  ["codex-cli", "Codex"],
]);

export interface Picks {
  readonly range: Range;
  readonly off: ReadonlySet<string>;
  readonly left: ReadonlySet<string>;
}

export interface Folder {
  readonly path: string;
  readonly name: string;
  readonly last: number;
  readonly nights: readonly number[];
  readonly sessions: readonly ImportsSession[];
}

export type Found =
  | { readonly kind: "looking" }
  | { readonly kind: "none" }
  | { readonly kind: "found"; readonly sessions: readonly ImportsSession[]; readonly at: number };

/** The chats Claude Code and Codex kept on this Mac, once the server has looked. */
export function useFound(connection: Connection): Found {
  const [found, setFound] = useState<Found>(() =>
    connection.supports("imports.scan") ? { kind: "looking" } : { kind: "none" },
  );

  useMountEffect(() => {
    if (!connection.supports("imports.scan")) return undefined;
    let live = true;
    const at = Date.now();

    void connection.call("imports.scan", { since: at - 30 * DAY }, { waits: true }).then(
      ({ sessions }) => {
        if (!live) return;
        setFound(sessions.length === 0 ? { kind: "none" } : { kind: "found", sessions, at });
      },
      () => {
        if (live) setFound({ kind: "none" });
      },
    );

    return () => {
      live = false;
    };
  });

  return found;
}

const baseName = (path: string): string => path.split("/").findLast((part) => part !== "") ?? path;

/** The sessions in the range whose agent is on, by folder, the folder that was busiest last first. */
export function foldersIn(
  sessions: readonly ImportsSession[],
  picks: Pick<Picks, "range" | "off">,
  at: number,
): readonly Folder[] {
  const start = at - picks.range * DAY;
  const byFolder = Map.groupBy(
    sessions.filter((session) => session.updated_at >= start && !picks.off.has(session.provider)),
    (session) => session.folder,
  );

  return [...byFolder]
    .map(([path, held]) => {
      const nights = Array.from({ length: picks.range }, () => 0);

      for (const session of held) {
        const night = Math.min(picks.range - 1, Math.floor((session.updated_at - start) / DAY));

        nights[night] = (nights[night] ?? 0) + 1;
      }

      return {
        path,
        name: baseName(path),
        last: Math.max(...held.map((session) => session.updated_at)),
        nights,
        sessions: held,
      };
    })
    .toSorted((one, other) => other.last - one.last);
}

export interface Bringing {
  readonly done: number;
  readonly of: number;
}

/** Names a session by its agent and that agent's own ID for it. */
export function sessionKey({ provider, id }: Pick<ImportsSession, "provider" | "id">): string {
  return `${provider} ${id}`;
}

/**
 * Brings the sessions in ten at a time, so `onStep` can say how far it is. A batch lost with the
 * connection is sent again once the server is back. Answers with the sessions that are left.
 */
export async function bringIn(
  connection: Connection,
  sessions: readonly ImportsSession[],
  onStep: (bringing: Bringing) => void,
): Promise<readonly ImportsFailed[]> {
  const failed: ImportsFailed[] = [];

  for (let from = 0; from < sessions.length; from += BATCH) {
    onStep({ done: from, of: sessions.length });
    const batch = sessions.slice(from, from + BATCH).map(({ provider, id }) => ({ provider, id }));

    try {
      const result = await connection.call("imports.run", { sessions: batch }, { waits: true });

      failed.push(...result.failed);
    } catch (cause) {
      const message = errorMessage(cause);

      return [
        ...failed,
        ...sessions.slice(from).map(({ provider, id }) => ({ provider, id, message })),
      ];
    }
  }
  onStep({ done: sessions.length, of: sessions.length });

  return failed;
}
