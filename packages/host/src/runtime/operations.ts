import { realpath, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  answersBytes,
  answersOnce,
  decodeInput,
  describeOperations,
  encodeOutput,
  mapped,
  namesOperation,
  outputFrames,
  SdkError,
} from "@nyte-ai/schema";
import type {
  ByteName,
  CallName,
  FrameName,
  Json,
  OperationName,
  WorkspaceId,
} from "@nyte-ai/schema";
import type { Connection } from "@nyte-ai/core";
import { missing } from "../fs-errors.ts";
import { classifyFile } from "../local/files/file-kind.ts";
import { readHead } from "../local/files/files.ts";
import { createIgnores } from "../local/files/tree.ts";
import type {
  Binding,
  BindingRequest,
  ByteBinding,
  CallBinding,
  FrameBinding,
} from "../serve/binding.ts";

export type OperationKind = "call" | "frames" | "bytes" | "upload";

export const UPLOADS: ReadonlySet<string> = new Set([
  "files.write",
  "job.write",
  "files.upload",
  "documents.write",
] satisfies readonly CallName[]);

export function operationKind(name: OperationName): OperationKind {
  if (answersOnce(name)) return UPLOADS.has(name) ? "upload" : "call";

  return answersBytes(name) || name === "job.output" ? "bytes" : "frames";
}

export function runtimeOperations(): readonly {
  readonly name: string;
  readonly kind: OperationKind;
  readonly summary: string;
  readonly local: boolean;
  readonly input: Json;
  readonly output: Json;
}[] {
  return describeOperations().flatMap((row) => {
    const name = row.name;

    if (!namesOperation(name)) return [];

    return [
      {
        name,
        kind: operationKind(name),
        summary: row.summary,
        local: row.local === true,
        input: row.input,
        output: row.output,
      },
    ];
  });
}

export async function callBinding<N extends CallName>(
  binding: Pick<CallBinding, N>,
  name: N,
  value: Json,
  request: BindingRequest,
): Promise<Json> {
  return encodeOutput(name, await binding[name](decodeInput(name, value), request));
}

async function frames<N extends FrameName>(
  binding: Pick<FrameBinding, N>,
  name: N,
  value: Json,
  request: BindingRequest,
): Promise<AsyncIterable<Json>> {
  return mapped(await binding[name](decodeInput(name, value), request), (frame) =>
    encodeOutput(name, frame),
  );
}

export type Opened =
  | { readonly kind: "frames"; readonly frames: AsyncIterable<Json> }
  | {
      readonly kind: "bytes";
      readonly meta: Json;
      readonly chunks: AsyncIterable<Uint8Array>;
      close(): Promise<void>;
    };

export async function openStream(
  binding: Binding,
  name: OperationName,
  value: Json,
  request: BindingRequest,
): Promise<Opened> {
  if (name === "job.output") {
    const output = await binding["job.output"](decodeInput(name, value), request);

    return {
      kind: "bytes",
      meta: null,
      chunks: outputFrames(output),
      close: async () => undefined,
    };
  }

  if (answersBytes(name)) return bytes(binding, name, value, request);

  if (answersOnce(name)) throw new Error(`${name} answers once; it has no stream.`);

  return { kind: "frames", frames: await frames(binding, name, value, request) };
}

export type FileResolution =
  | { readonly kind: "kernel" }
  | { readonly kind: "bytes"; readonly path: string; readonly size: number; readonly mime: string }
  | { readonly kind: "stat"; readonly path: string }
  | {
      readonly kind: "scan";
      readonly root: string;
      readonly directory: string;
      readonly ignored: "exclude" | "include";
      readonly prefix: string | null;
    };

export function fileResolver(
  connection: Connection,
): (name: OperationName, value: Json) => Promise<FileResolution> {
  const folders = new Map<WorkspaceId, Promise<string | null>>();

  const localRoot = async (id: WorkspaceId): Promise<string | null> => {
    const files = await connection.workspace(id).files();

    if (files.kind === "denied") throw new SdkError("denied", `files: ${files.reason}`);

    if (files.kind !== "available") throw new SdkError("unavailable", `files: ${files.reason}`);
    const known = folders.get(id) ?? readLocalFolder(connection, id);
    folders.set(id, known);
    known.catch(() => folders.delete(id));
    const folder = await known;

    return folder === null ? null : realpath(folder).catch(() => null);
  };

  return async (name, value) => {
    switch (name) {
      case "files.bytes": {
        const input = decodeInput(name, value);
        const root = await localRoot(input.workspace);

        if (root === null) return { kind: "kernel" };
        const path = isAbsolute(input.path) ? input.path : join(root, input.path);
        const stats = await stat(path).catch(missing);

        if (stats === null || !stats.isFile()) {
          throw new SdkError("unknown", `No file is at ${input.path}.`);
        }

        return {
          kind: "bytes",
          path,
          size: stats.size,
          mime: classifyFile(path, await readHead(path)).mime,
        };
      }

      case "files.stat": {
        const input = decodeInput(name, value);
        const root = await localRoot(input.workspace);

        if (root === null) return { kind: "kernel" };

        return { kind: "stat", path: isAbsolute(input.path) ? input.path : join(root, input.path) };
      }

      case "files.scan": {
        const input = decodeInput(name, value);
        const root = await localRoot(input.workspace);

        if (root === null) return { kind: "kernel" };
        const directory = input.directory ?? "";
        const own = isAbsolute(directory);
        const base = own ? directory : root;
        const start = own ? "" : directory;

        const ignored =
          input.ignored === "include" ||
          (start !== "" && (await createIgnores(base).ignored(start, true)))
            ? "include"
            : "exclude";

        return {
          kind: "scan",
          root: base,
          directory: start,
          ignored,
          prefix: own ? directory : null,
        };
      }

      default:
        throw new SdkError("invalid", `The server reads no ${name} itself.`);
    }
  };
}

async function readLocalFolder(connection: Connection, id: WorkspaceId): Promise<string | null> {
  const { target } = await connection.workspace(id).info();

  return target.kind === "local" && "path" in target ? target.path : null;
}

async function bytes<N extends ByteName>(
  binding: Pick<ByteBinding, N>,
  name: N,
  value: Json,
  request: BindingRequest,
): Promise<Opened> {
  const body = await binding[name](decodeInput(name, value), request);
  const reader = body.reader;

  return {
    kind: "bytes",
    meta: { size: reader.size, mime: reader.mime, headers: body.headers ?? {} },
    chunks: reader.chunks(),
    close: () => reader.close(),
  };
}
