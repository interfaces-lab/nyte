import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { ShellDefaultApp } from "../shared/bridge-contract.ts";
import { CODE_CONTENT_TYPES } from "../shared/document-types.ts";

export type CommandRunner = (executable: string, args: readonly string[]) => Promise<string>;

const OSASCRIPT = "/usr/bin/osascript";

const LAUNCHCTL = "/bin/launchctl";

const LAUNCH_SERVICES_LABEL = "com.apple.lsd";

const ALL_ROLES = 0xff_ff_ff_ff;

const LAUNCH_SERVICES_SCRIPT = String.raw`
ObjC.import("CoreServices");
ObjC.import("AppKit");

function write(file, bundle, types) {
  const url = $.NSURL.fileURLWithPath($(file));
  const root = $.NSFileManager.defaultManager.fileExistsAtPath($(file))
    ? $.NSPropertyListSerialization.propertyListWithDataOptionsFormatError($.NSData.dataWithContentsOfURL(url), $.NSPropertyListMutableContainersAndLeaves, null, null)
    : $.NSMutableDictionary.dictionary;
  if (root.isNil()) throw new Error("Couldn't read " + file);

  const wanted = new Set(types.map((type) => type.toLowerCase()));
  const handlers = $.NSMutableArray.array;
  const before = root.objectForKey($("LSHandlers"));
  for (let index = 0; index < (before.isNil() ? 0 : before.count); index += 1) {
    const entry = before.objectAtIndex(index);
    const type = entry.objectForKey($("LSHandlerContentType"));
    if (type.isNil() || !wanted.has(ObjC.unwrap(type).toLowerCase())) handlers.addObject(entry);
  }
  for (const type of types) handlers.addObject($({ LSHandlerContentType: type, LSHandlerRoleAll: bundle }));
  root.setObjectForKey(handlers, $("LSHandlers"));

  const data = $.NSPropertyListSerialization.dataWithPropertyListFormatOptionsError(root, $.NSPropertyListBinaryFormat_v1_0, 0, null);
  if (!data.writeToURLAtomically(url, true)) throw new Error("Couldn't write " + file);
}

function run(argv) {
  const [mode, bundle, file, ...types] = argv;

  if (mode === "write") write(file, bundle, types);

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

  return JSON.stringify({ handlers, names });
}
`;

const answer = Compile(
  Type.Object({
    handlers: Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()])),
    names: Type.Record(Type.String(), Type.String()),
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
  readonly bundleId: string | undefined;
  readonly run?: CommandRunner;
  readonly types?: readonly string[];
  readonly settingsFile?: string;
}

/** From macOS 26.4 the public API asks the person to confirm each type in its own dialog. */
export function createDefaultApp({
  platform,
  bundleId,
  run = runFile,
  types = CODE_CONTENT_TYPES,
  settingsFile = join(
    homedir(),
    "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist",
  ),
}: DefaultAppOptions) {
  const ask = async (mode: "read" | "write", bundle: string): Promise<ShellDefaultApp> =>
    readAnswer(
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
            settingsFile,
            ...types,
          ]),
        ),
      ),
      bundle,
      types,
    );

  const launchServicesPid = async (): Promise<string | undefined> =>
    /"PID" = (\d+);/.exec(await run(LAUNCHCTL, ["list", LAUNCH_SERVICES_LABEL]))?.[1];

  return {
    async read(): Promise<ShellDefaultApp> {
      if (platform !== "darwin" || bundleId === undefined) return { kind: "unavailable" };

      return ask("read", bundleId);
    },
    async claim(): Promise<ShellDefaultApp> {
      if (platform !== "darwin" || bundleId === undefined) return { kind: "unavailable" };
      await ask("write", bundleId);

      const before = await launchServicesPid();
      if (before !== undefined) {
        await run("/bin/kill", [before]);
        for (let tries = 0; tries < 40 && (await launchServicesPid()) === before; tries += 1) {
          await delay(50);
        }
      }

      return ask("read", bundleId);
    },
  };
}

export type DefaultApp = ReturnType<typeof createDefaultApp>;
