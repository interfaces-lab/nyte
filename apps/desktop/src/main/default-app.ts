import { execFile } from "node:child_process";
import { basename } from "node:path";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { ShellDefaultApp } from "../shared/bridge-contract.ts";
import { CODE_CONTENT_TYPES } from "../shared/document-types.ts";

/** Runs `executable` with `args` and answers what it printed; rejects when it exits with an error. */
export type CommandRunner = (executable: string, args: readonly string[]) => Promise<string>;

const OSASCRIPT = "/usr/bin/osascript";

const ALL_ROLES = 0xff_ff_ff_ff;

// WARNING: pass every value after `--` as an argument, never in the script text, so no path or ID runs as code.
const LAUNCH_SERVICES_SCRIPT = String.raw`
ObjC.import("CoreServices");
ObjC.import("AppKit");

function run(argv) {
  const [mode, bundle, ...types] = argv;
  const failed = [];

  if (mode === "claim") {
    for (const type of types) {
      const status = $.LSSetDefaultRoleHandlerForContentType($(type), ${String(ALL_ROLES)}, $(bundle));
      if (status !== 0) failed.push(type);
    }
  }

  const handlers = {};
  for (const type of types) {
    const ref = $.LSCopyDefaultRoleHandlerForContentType($(type), ${String(ALL_ROLES)});
    const handler = ref ? ObjC.unwrap(ObjC.castRefToObject(ref)) : undefined;
    handlers[type] = typeof handler === "string" ? handler : null;
  }

  const names = {};
  for (const id of new Set(Object.values(handlers).filter((value) => value !== null))) {
    const url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier($(id));
    if (!url.isNil()) names[id] = ObjC.unwrap(url.path);
  }

  return JSON.stringify({ handlers, names, failed });
}
`;

const answer = Compile(
  Type.Object({
    handlers: Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()])),
    names: Type.Record(Type.String(), Type.String()),
    failed: Type.Array(Type.String()),
  }),
);

type Answer = ReturnType<typeof answer.Parse>;

function runFile(executable: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      args,
      { encoding: "utf8", maxBuffer: 1_048_576, timeout: 15_000 },
      (error, stdout) => {
        if (error !== null) reject(error);
        else resolve(stdout);
      },
    );
  });
}

/**
 * What opens code and text files now, from each type's handler: Nyte when it handles every one,
 * else the first other app found, in the order of `types`, which starts with source code.
 */
export function readAnswer(
  found: Answer,
  bundleId: string,
  types: readonly string[],
): ShellDefaultApp {
  const handlers = types.flatMap((type) => found.handlers[type] ?? []);
  const ours = (handler: string): boolean => handler.toLowerCase() === bundleId.toLowerCase();

  if (handlers.length === types.length && handlers.every(ours)) return { kind: "nyte" };

  const other = handlers.find((handler) => !ours(handler));
  const path = other === undefined ? undefined : found.names[other];

  return path === undefined ? { kind: "other" } : { kind: "other", name: basename(path, ".app") };
}

export interface DefaultAppOptions {
  readonly platform: NodeJS.Platform;
  /** This copy's bundle ID; nothing for a development build, which declares no types to claim. */
  readonly bundleId: string | undefined;
  readonly run?: CommandRunner;
  readonly types?: readonly string[];
}

/** What opens code and text files in Finder, and making it Nyte. Only on a packaged macOS copy. */
export function createDefaultApp({
  platform,
  bundleId,
  run = runFile,
  types = CODE_CONTENT_TYPES,
}: DefaultAppOptions) {
  const ask = async (mode: "read" | "claim", bundle: string): Promise<Answer> =>
    answer.Parse(
      JSON.parse(
        await run(OSASCRIPT, [
          "-l",
          "JavaScript",
          "-e",
          LAUNCH_SERVICES_SCRIPT,
          "--",
          mode,
          bundle,
          ...types,
        ]),
      ),
    );

  return {
    async read(): Promise<ShellDefaultApp> {
      if (platform !== "darwin" || bundleId === undefined) return { kind: "unavailable" };

      return readAnswer(await ask("read", bundleId), bundleId, types);
    },
    async claim(): Promise<ShellDefaultApp> {
      if (platform !== "darwin" || bundleId === undefined) return { kind: "unavailable" };
      const found = await ask("claim", bundleId);

      if (found.failed.length > 0) {
        throw new Error(`macOS refused Nyte as the app for ${found.failed.join(", ")}.`);
      }

      return readAnswer(found, bundleId, types);
    },
  };
}

export type DefaultApp = ReturnType<typeof createDefaultApp>;
