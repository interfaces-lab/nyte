import { execFileSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { sign } from "@electron/osx-sign";
import { Arch } from "electron-builder";
import type { AfterPackContext, Configuration, MacConfiguration } from "electron-builder";
import { findPackagedBuild, PACKAGED_BUILDS } from "./src/shared/desktop-builds.ts";
import { CODE_CONTENT_TYPES, IMPORTED_CODE_TYPES } from "./src/shared/document-types.ts";
import packageMetadata from "./package.json" with { type: "json" };

const build = findPackagedBuild(
  process.env["NYTE_DESKTOP_BUILD"] || PACKAGED_BUILDS.production.name,
);

const version = process.env["NYTE_RELEASE_VERSION"] ?? packageMetadata.version;

const nightly = version.includes("-nightly.");

const ENGINE = [
  "nyte-agent.cjs",
  "codemode-worker.cjs",
  "grok-build-worker.cjs",
  "quickjs.wasm",
  "extensions",
];

const BUILT_CLI = [
  { from: "../../server/nyte", to: "nyte" },
  { from: "../tui/dist/nyte-tui", to: "nyte-tui" },
  { from: "../tui/dist/nyte-tui.version", to: "nyte.version" },
  ...ENGINE.map((name) => ({ from: `../../packages/agent/dist/${name}`, to: name })),
];

const cliFrom = process.env["NYTE_CLI_FROM"];

const CLI =
  cliFrom === undefined ? BUILT_CLI : BUILT_CLI.map(({ to }) => ({ from: join(cliFrom, to), to }));

const PAGES = ["index.html", "code.html", "settings.html"];

const CLI_ENTITLEMENTS = join(import.meta.dirname, "..", "tui", "entitlements.plist");

const MACH_O = Buffer.from("cffaedfe", "hex");

const ELF = Buffer.from("7f454c46", "hex");

const MACH_O_CPUS = new Map([
  [0x01_00_00_0c, "arm64"],
  [0x01_00_00_07, "x64"],
  [12, "arm"],
  [7, "x86"],
]);

const ELF_MACHINES = new Map([
  [183, "arm64"],
  [62, "x64"],
  [40, "arm"],
  [3, "x86"],
]);

function* offsets(bytes: Buffer, magic: Buffer, length: number): Generator<number> {
  for (let at = 0; at + length <= bytes.length; at++) {
    if (bytes[at] === magic[0] && bytes.subarray(at, at + magic.length).equals(magic)) yield at;
  }
}

function nativeImages(bytes: Buffer): { readonly offset: number; readonly arch: string }[] {
  const images: { readonly offset: number; readonly arch: string }[] = [];

  for (const at of offsets(bytes, MACH_O, 8)) {
    const arch = MACH_O_CPUS.get(bytes.readUInt32LE(at + 4));

    if (arch !== undefined) images.push({ offset: at, arch });
  }

  for (const at of offsets(bytes, ELF, 24)) {
    const width = bytes[at + 4];
    const order = bytes[at + 5];

    if ((width !== 1 && width !== 2) || (order !== 1 && order !== 2) || bytes[at + 6] !== 1) {
      continue;
    }
    const little = order === 1;
    const machine = little ? bytes.readUInt16LE(at + 18) : bytes.readUInt16BE(at + 18);

    if ((little ? bytes.readUInt32LE(at + 20) : bytes.readUInt32BE(at + 20)) === 1) {
      images.push({ offset: at, arch: ELF_MACHINES.get(machine) ?? `machine ${String(machine)}` });
    }
  }

  return images.toSorted((left, right) => left.offset - right.offset);
}

async function verifyResources(context: AfterPackContext): Promise<void> {
  const resources = context.packager.getResourcesDir(context.appOutDir);

  for (const page of PAGES) {
    if ((await stat(join(resources, "ui", page)).catch(() => undefined))?.isFile() !== true) {
      throw new Error(
        `The app's UI is missing ${join(resources, "ui", page)}: build apps/desktop first.`,
      );
    }
  }

  if (context.electronPlatformName !== "win32") await verifyBundledCli(context, resources);
}

async function verifyBundledCli(context: AfterPackContext, resources: string): Promise<void> {
  const arch = Arch[context.arch];
  const version = context.packager.appInfo.version;
  const stated = (await readFile(join(resources, "nyte.version"), "utf8")).trim();

  for (const name of ENGINE) {
    if ((await stat(join(resources, name)).catch(() => undefined)) === undefined) {
      throw new Error(
        `The server's engine is missing ${join(resources, name)}: build packages/agent first.`,
      );
    }
  }

  if (
    !(await readFile(join(resources, "nyte-agent.cjs"), "utf8")).includes(JSON.stringify(version))
  ) {
    throw new Error(
      `The bundled engine isn't ${version}, and the server turns away an engine of another version: build packages/agent with NYTE_RELEASE_VERSION=${version}.`,
    );
  }

  for (const name of ["nyte", "nyte-tui"]) {
    const cli = join(resources, name);
    const images = nativeImages(await readFile(cli));
    const wrong = images.filter((image) => image.arch !== arch);

    if (images[0]?.offset !== 0) throw new Error(`The bundled ${cli} is not a native executable.`);

    if (wrong.length > 0) {
      throw new Error(
        `The bundled ${cli} must hold only ${arch} code, but has ${wrong.map((image) => `${image.arch} at byte ${String(image.offset)}`).join(", ")}.`,
      );
    }

    const reported = execFileSync(cli, [name === "nyte" ? "version" : "--version"], {
      encoding: "utf8",
    }).trim();

    if (stated !== version || reported !== version) {
      throw new Error(
        `The bundled ${name} is ${reported} and its nyte.version says ${stated}, but Nyte is ${version}.`,
      );
    }
  }
}

const DOCUMENT_TYPES = [
  { CFBundleTypeName: "Folder", CFBundleTypeRole: "Editor", LSItemContentTypes: ["public.folder"] },
  {
    CFBundleTypeName: "Code and text file",
    CFBundleTypeRole: "Editor",
    LSHandlerRank: "Alternate",
    LSItemContentTypes: CODE_CONTENT_TYPES,
  },
];

const mac = {
  category: "public.app-category.developer-tools",
  icon: "build/icon.icns",
  target: [
    { target: "dmg", arch: ["arm64"] },
    { target: "zip", arch: ["arm64"] },
  ],
  hardenedRuntime: true,
  timestamp: process.env["NYTE_SIGN_TIMESTAMP"],
  forceCodeSigning: true,
  entitlements: "build/entitlements.mac.plist",
  entitlementsInherit: "build/entitlements.mac.plist",
  extendInfo: {
    CFBundleDocumentTypes: DOCUMENT_TYPES,
    UTImportedTypeDeclarations: IMPORTED_CODE_TYPES.map((type) => ({
      UTTypeIdentifier: type.identifier,
      UTTypeDescription: type.description,
      UTTypeConformsTo: type.conformsTo,
      UTTypeTagSpecification: { "public.filename-extension": type.extensions },
    })),
    CFBundleIconName: "Icon",
  },
  extraResources: [
    ...CLI,
    { from: "build/Assets.car", to: "Assets.car" },
    { from: "resources/icon.png", to: "icon.png" },
    { from: "resources/icon-day.png", to: "icon-day.png" },
    { from: "resources/trayTemplate.png", to: "trayTemplate.png" },
    { from: "resources/trayTemplate@2x.png", to: "trayTemplate@2x.png" },
    { from: "resources/adblock.generated.bin", to: "adblock.bin" },
  ],
  sign: (options) =>
    sign({
      ...options,
      ignore: (file) =>
        file.startsWith(join(options.app, "Contents", "Resources", "ui", "/")) ||
        (cliFrom !== undefined &&
          ["nyte", "nyte-tui"].some(
            (name) => file === join(options.app, "Contents", "Resources", name),
          )) ||
        [options.ignore ?? []]
          .flat()
          .some((pattern) =>
            typeof pattern === "function" ? pattern(file) : new RegExp(pattern, "u").test(file),
          ),
      optionsForFile: (file) => {
        const defaults = options.optionsForFile?.(file) ?? {};

        if (file === join(options.app, "Contents", "Resources", "nyte-tui")) {
          return { ...defaults, entitlements: CLI_ENTITLEMENTS };
        }

        return file === join(options.app, "Contents", "Resources", "nyte")
          ? { ...defaults, entitlements: [] }
          : defaults;
      },
    }),
} satisfies MacConfiguration;

export default {
  appId: build.appId,
  productName: build.name,
  executableName: build.name,
  extraMetadata: { name: build.name, productName: build.name, version },
  artifactName: "Nyte-${version}-${os}-${arch}.${ext}",
  publish:
    build === PACKAGED_BUILDS.updateTest
      ? { provider: "generic", url: "http://localhost:8917" }
      : {
          provider: "github",
          owner: "interfaces-lab",
          repo: "nyte",
          releaseType: nightly ? "prerelease" : "release",
          channel: nightly ? "nightly" : "latest",
        },
  directories: { output: "dist", buildResources: "build" },
  files: [
    "out/**/*",
    "!out/renderer{,/**/*}",
    "!out/renderer-dev{,/**/*}",
    "package.json",
    "!node_modules{,/**/*}",
  ],
  extraResources: [{ from: "out/renderer", to: "ui" }],
  mac: build === PACKAGED_BUILDS.production ? mac : { ...mac, notarize: false },
  dmg: {
    contents: [
      { x: 130, y: 220, type: "file" },
      { x: 410, y: 220, type: "link", path: "/Applications" },
      { x: 130, y: 540, type: "position", path: ".background.tiff" },
      { x: 410, y: 540, type: "position", path: ".VolumeIcon.icns" },
    ],
  },
  afterPack: verifyResources,
  linux: {
    target: ["AppImage"],
    category: "Development",
    executableName: build.name,
    extraResources: CLI,
  },
  win: { target: ["nsis"], executableName: build.name },
} satisfies Configuration;
