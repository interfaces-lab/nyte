import { execFile } from "node:child_process";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { ShellFontCatalog } from "../../shared/bridge-contract.ts";

const EMPTY_CATALOG: ShellFontCatalog = { sans: [], monospace: [] };

const fontCatalogSchema = Type.Object(
  {
    sans: Type.Array(Type.String()),
    monospace: Type.Array(Type.String()),
  },
  { additionalProperties: false },
);

const MACOS_FONT_SCRIPT = String.raw`
ObjC.import("AppKit");

const manager = $.NSFontManager.sharedFontManager;
const fixedPitchMask = Number($.NSFixedPitchFontMask);
const symbolicClass = 12;
const sans = [];
const monospace = [];

for (const nativeFamily of ObjC.unwrap(manager.availableFontFamilies)) {
  const family = ObjC.unwrap(nativeFamily);
  if (typeof family !== "string" || family.startsWith(".")) continue;

  const font = manager.fontWithFamilyTraitsWeightSize(nativeFamily, 0, 5, 13);
  if (font.isNil()) continue;

  const managerTraits = Number(manager.traitsOfFont(font));
  const stylisticClass = Number(font.fontDescriptor.symbolicTraits) >>> 28;
  if ((managerTraits & fixedPitchMask) !== 0) monospace.push(family);
  else if (stylisticClass !== symbolicClass) sans.push(family);
}

JSON.stringify({ sans, monospace });
`;

type CommandRunner = (executable: string, arguments_: readonly string[]) => Promise<string>;

const READ_TIMEOUT_MS = 10_000;

/**
 * Runs `executable` with `arguments_` and resolves to what it printed. Rejects when it fails, or
 * when it is still running after `timeoutMs`, which defaults to ten seconds.
 */
export function runFile(
  executable: string,
  arguments_: readonly string[],
  timeoutMs = READ_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      arguments_,
      { encoding: "utf8", maxBuffer: 1_048_576, windowsHide: true, timeout: timeoutMs },
      (error, stdout) => {
        if (error !== null) reject(error);
        else resolve(stdout);
      },
    );
  });
}

function normalizedFamilies(families: readonly string[]): readonly string[] {
  const hasControlCharacter = (value: string): boolean => {
    for (let index = 0; index < value.length; index += 1) {
      const codeUnit = value.charCodeAt(index);

      if (codeUnit <= 31 || codeUnit === 127) return true;
    }

    return false;
  };

  const unique = new Set(
    families
      .values()
      .map((family) => family.trim())
      .filter(
        (family) =>
          family !== "" &&
          !family.startsWith(".") &&
          family.length <= 128 &&
          !hasControlCharacter(family),
      ),
  );

  return [...unique].sort((left, right) => left.localeCompare(right));
}

function parseMacOSCatalog(output: string): ShellFontCatalog {
  const parsed: unknown = JSON.parse(output);
  const catalog = Value.Parse(fontCatalogSchema, parsed);

  return {
    sans: normalizedFamilies(catalog.sans),
    monospace: normalizedFamilies(catalog.monospace),
  };
}

function parseFontconfigCatalog(output: string): ShellFontCatalog {
  const sans: string[] = [];
  const monospace: string[] = [];

  for (const line of output.split("\n")) {
    const separator = line.lastIndexOf("\t");

    if (separator < 0) continue;
    const spacing = Number.parseInt(line.slice(separator + 1), 10);
    const target = spacing >= 90 ? monospace : sans;
    target.push(...line.slice(0, separator).split(","));
  }

  return { sans: normalizedFamilies(sans), monospace: normalizedFamilies(monospace) };
}

export async function readLocalFonts(
  platform: NodeJS.Platform,
  run: CommandRunner = runFile,
): Promise<ShellFontCatalog> {
  if (platform === "darwin") {
    return parseMacOSCatalog(
      await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", MACOS_FONT_SCRIPT]),
    );
  }

  if (platform === "linux") {
    return parseFontconfigCatalog(
      await run("/usr/bin/fc-list", [String.raw`--format=%{family}\t%{spacing}\n`]),
    );
  }

  return EMPTY_CATALOG;
}

/**
 * Wraps `read` so it runs once and every later call gets the same answer. A read that fails
 * resolves to an empty catalogue and isn't kept, so the next call reads again.
 */
export function cachedFonts(
  read: () => Promise<ShellFontCatalog>,
): () => Promise<ShellFontCatalog> {
  let kept: Promise<ShellFontCatalog> | undefined;

  return () => {
    kept ??= read().catch(() => {
      kept = undefined;

      return EMPTY_CATALOG;
    });

    return kept;
  };
}

/** Resolves to the font families installed on this machine. They are read on the first call. */
export const localFonts = cachedFonts(() => readLocalFonts(process.platform));
