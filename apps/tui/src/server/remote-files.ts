import { stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { attachmentUploadPath, uploadedFile } from "@nyte-ai/sdk/connect";
import type { LocalFile, Upload } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { printable } from "../cli/report.ts";

/** What is at a path on the server's machine, as `files.stat` answers. */
export type RemoteStat = (
  path: string,
) => Promise<{ readonly exists: boolean; readonly folder?: boolean }>;

/** The most a file sent from this Mac can be, as the server's attachments take. */
export const ATTACHMENT_LIMIT = 100 * 1024 * 1024;

/**
 * The folder a remote TUI started in `localCwd` works in on the server: the same path when the
 * server has it, else the same place under the server's home, else the server's home, as an SSH
 * login would start.
 */
export async function startFolder(input: {
  readonly localCwd: string;
  readonly localHome: string;
  readonly serverHome: string | undefined;
  readonly statRemote: RemoteStat;
}): Promise<string> {
  const { localCwd, localHome, serverHome, statRemote } = input;
  const serverHasFolder = async (path: string): Promise<boolean> => {
    try {
      const there = await statRemote(path);

      return there.exists && there.folder === true;
    } catch {
      return false;
    }
  };

  if (serverHome === undefined) {
    return localCwd;
  }

  const inside = relative(localHome, localCwd);
  const mapped =
    inside !== "" && inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)
      ? join(serverHome, inside)
      : null;

  if (mapped === null || mapped === localCwd) {
    return (await serverHasFolder(localCwd)) ? localCwd : serverHome;
  }

  const [hasExact, hasMapped] = await Promise.all([
    serverHasFolder(localCwd),
    serverHasFolder(mapped),
  ]);

  if (hasExact) return localCwd;
  if (hasMapped) return mapped;

  return serverHome;
}

const QUOTED = /(?<=^|\s)(?<quote>["'])(?<path>(?:~\/|\/)[^"'\n]+)\k<quote>/gu;

const BARE = /(?<=^|\s)(?<path>(?:~\/|\/)(?:\\.|[^\s"'])+)/gu;

const TRAILING = /[.,;:!?)]+$/u;

const SHELL_ESCAPED = /\\([ ()'&\\])/gu;

/** The paths a message names as a terminal pastes a dropped file: bare, quoted, or with `\ ` for spaces. */
export function namedPaths(text: string, localHome: string): readonly string[] {
  const found = [
    ...[...text.matchAll(QUOTED)].map((match) => match.groups?.["path"] ?? ""),
    ...[...text.matchAll(BARE)].map((match) =>
      (match.groups?.["path"] ?? "").replace(TRAILING, "").replaceAll(SHELL_ESCAPED, "$1"),
    ),
  ];
  const expanded = found
    .filter((path) => path !== "" && path !== "/")
    .map((path) => (path.startsWith("~/") ? join(localHome, path.slice(2)) : path));

  return [...new Set(expanded)];
}

export interface Attachments {
  readonly files: readonly Omit<LocalFile, "id">[];
  /** Why the message can't go, such as a file over the limit; null when it can. */
  readonly refused: string | null;
}

/**
 * The files a message sent from this Mac carries: each file it names that is on this Mac and not
 * on the server, so the agent reads it there. The text stays as written.
 */
export async function attachmentsFor(input: {
  readonly text: string;
  readonly localHome: string;
  readonly statRemote: RemoteStat;
}): Promise<Attachments> {
  const candidates = namedPaths(input.text, input.localHome);

  if (candidates.length === 0) return { files: [], refused: null };

  const localStats = await Promise.all(
    candidates.map(async (path) => ({ path, here: await stat(path).catch(() => null) })),
  );
  const localFiles = localStats.filter(
    (entry): entry is { readonly path: string; readonly here: NonNullable<typeof entry.here> } =>
      entry.here?.isFile() === true,
  );

  if (localFiles.length === 0) return { files: [], refused: null };

  const remoteStats = await Promise.all(
    localFiles.map(async ({ path, here }) => ({
      path,
      here,
      there: await input.statRemote(path).catch(() => ({ exists: false })),
    })),
  );

  const files: Omit<LocalFile, "id">[] = [];

  for (const { path, here, there } of remoteStats) {
    if (there.exists) continue;

    if (here.size > ATTACHMENT_LIMIT) {
      return {
        files: [],
        refused: `${printable(basename(path))} is over 100 MB, so it can't be sent.`,
      };
    }

    files.push({ kind: "local", name: basename(path), uri: path });
  }

  return { files, refused: null };
}

/** Puts a file from this Mac on the server at `address`, for the outbox to send with its message. */
export function remoteUploader(address: string, request: typeof fetch = fetch): Upload {
  return async ({ chat, file, signal }) => {
    const info = await stat(file.uri).catch((cause: unknown) => {
      throw new ServerError(
        "bad_request",
        `Couldn't read ${printable(file.name)} on this Mac: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    });

    if (!info.isFile()) {
      throw new ServerError("bad_request", `${printable(file.name)} is no longer a regular file.`);
    }

    if (info.size > ATTACHMENT_LIMIT) {
      throw new ServerError(
        "bad_request",
        `${printable(file.name)} is over 100 MB, so it can't be sent.`,
      );
    }

    const body = Bun.file(file.uri);
    const response = await request(
      new URL(attachmentUploadPath({ chat, id: file.id, name: file.name }), address),
      { method: "PUT", body, redirect: "error", signal },
    );
    const parsed: unknown = await response.json().catch(() => undefined);

    return uploadedFile({ status: response.status, body: parsed });
  };
}
