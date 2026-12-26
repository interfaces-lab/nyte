import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { first } from "@nyte-ai/sdk/server";
import type { IdChat } from "@nyte-ai/sdk/server";
import type {
  BringEnd,
  ChangesHere,
  LandEnd,
  LeftBehind,
  MoveChatEnd,
} from "../../shared/hosts-contract.ts";
import { CREDENTIAL_HEADER } from "../local-proxy.ts";
import type { ServerRoute } from "./hosts.ts";

async function refusal(answer: Response): Promise<Error> {
  const body: unknown = await answer.json().catch(() => undefined);

  return new Error(
    typeof body === "object" &&
      body !== null &&
      "message" in body &&
      typeof body.message === "string"
      ? body.message
      : `The server answered ${String(answer.status)}.`,
  );
}

async function relay(
  from: ServerRoute,
  to: ServerRoute,
  folder: string,
  chat?: IdChat,
): Promise<{ readonly id: string; readonly left: readonly LeftBehind[] }> {
  const id = randomUUID();
  const { left } = await from.connection.call("moves.pack", {
    id,
    folder,
    ...(chat === undefined ? {} : { chat }),
  });
  const path = `/api/moves?${new URLSearchParams({ id }).toString()}`;
  const got = await fetch(`${from.proxy.origin}${path}`, {
    headers: { [CREDENTIAL_HEADER]: from.proxy.token },
  });

  if (!got.ok || got.body === null) throw await refusal(got);
  const length = got.headers.get("content-length");
  const sent: RequestInit & { readonly duplex: "half" } = {
    method: "PUT",
    headers: {
      [CREDENTIAL_HEADER]: to.proxy.token,
      ...(length === null ? {} : { "content-length": length }),
    },
    body: got.body,
    duplex: "half",
  };
  const put = await fetch(`${to.proxy.origin}${path}`, sent);

  if (!put.ok) throw await refusal(put);

  return { id, left };
}

async function findProject(route: ServerRoute, remote: string): Promise<string | undefined> {
  return (await route.connection.call("moves.match", { remote })).folders[0];
}

const repositoryName = (remote: string): string =>
  /(?<name>[^/:]+?)(?:\.git)?\/*$/u.exec(remote)?.groups?.["name"] ?? "project";

async function clonePath(route: ServerRoute, remote: string): Promise<string> {
  const { workspaces } = await first(route.connection, "workspaces.watch", {});
  const beside = workspaces[0]?.path;
  const { home } = await route.connection.call("server.version", {});

  return join(beside === undefined ? (home ?? "/") : dirname(beside), repositoryName(remote));
}

export async function readRemote(route: ServerRoute, folder: string): Promise<string | undefined> {
  return (await route.connection.call("moves.remote", { folder })).remote;
}

export async function changesHere(
  here: ServerRoute,
  there: ServerRoute,
  folder: string,
): Promise<ChangesHere | null> {
  const remote = await readRemote(there, folder);
  const found = remote === undefined ? undefined : await findProject(here, remote);

  if (found === undefined) return null;
  const { files } = await here.connection.call("git.status", { folder: found });

  return files.length === 0 ? null : { folder: found, files: files.length };
}

export async function bring(
  from: ServerRoute,
  to: ServerRoute,
  input: { readonly chat: IdChat; readonly from: string; readonly to: string },
): Promise<BringEnd> {
  const packed = await relay(from, to, input.from);
  const { folder } = await to.connection.call("moves.open", {
    id: packed.id,
    folder: input.to,
    chat: input.chat,
  });

  return { folder, left: packed.left };
}

export async function moveChat(
  from: ServerRoute,
  to: ServerRoute,
  input: { readonly chat: IdChat; readonly folder: string },
): Promise<MoveChatEnd> {
  const remote = await readRemote(from, input.folder);

  if (remote === undefined) {
    throw new Error("The chat's repository has no remote, so the other host can't find it.");
  }
  const project = await findProject(to, remote);

  if (project === undefined) {
    return { kind: "no-project", remote, path: await clonePath(to, remote) };
  }
  const packed = await relay(from, to, input.folder, input.chat);
  const chat: IdChat = `chat_${randomUUID()}`;
  const opened = await to.connection.call("moves.open", { id: packed.id, folder: project, chat });

  if (!opened.chat) {
    const { title } = (await from.connection.call("chats.read", { chat: input.chat, brief: true }))
      .chat;

    await to.connection.call("chats.create", { id: chat, folder: opened.folder, title });
  }
  await from.connection.call("chats.settle", { chat: input.chat }).catch(() => undefined);

  return { kind: "moved", chat, left: packed.left };
}

export async function clone(
  route: ServerRoute,
  input: { readonly url: string; readonly path: string },
): Promise<void> {
  const id = `workspace_${randomUUID()}` as const;

  const cloning = route.connection.watch("workspaces.clone", { id, ...input });

  for await (const { phase } of cloning) console.info(`Cloning ${input.path}: ${phase}`);
}

export async function land(from: ServerRoute, to: ServerRoute, folder: string): Promise<LandEnd> {
  const remote = await readRemote(from, folder);

  if (remote === undefined) {
    throw new Error(
      "This repository has no remote, so its checkout on the other host can't be found.",
    );
  }
  const project = await findProject(to, remote);

  if (project === undefined) return { kind: "no-project", remote };
  const packed = await relay(from, to, folder);
  const landed = await to.connection.call("moves.land", { id: packed.id, folder: project });

  return {
    kind: "landed",
    move: packed.id,
    folder: project,
    branch: landed.branch,
    files: landed.files,
    mixed: landed.mixed,
    left: packed.left,
  };
}
