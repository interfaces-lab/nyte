import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const app = join(import.meta.dirname, "..");
const build = join(app, "build");
const resources = join(app, "resources");
const document = join(build, "icon.icon");

if (process.platform !== "darwin") {
  throw new Error("Icons render with Icon Composer, which runs only on macOS.");
}

const developer = execFileSync("xcode-select", ["--print-path"], { encoding: "utf8" }).trim();
const ICTOOL = join(
  developer,
  "..",
  "Applications",
  "Icon Composer.app",
  "Contents",
  "Executables",
  "ictool",
);

const MAX_SCALE = 8;
const MAX_RENDER = 4096;

const LOOKS = { night: "Dark", day: "Default" };

const ICNS_CANVASES = [16, 32, 64, 128, 256, 512, 1024];
const ICONSET = [
  ["icon_16x16.png", 16],
  ["icon_16x16@2x.png", 32],
  ["icon_32x32.png", 32],
  ["icon_32x32@2x.png", 64],
  ["icon_128x128.png", 128],
  ["icon_128x128@2x.png", 256],
  ["icon_256x256.png", 256],
  ["icon_256x256@2x.png", 512],
  ["icon_512x512.png", 512],
  ["icon_512x512@2x.png", 1024],
];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

const work = await mkdtemp(join(tmpdir(), "nyte-icons-"));

try {
  const compose = join(work, "compose");
  run("xcrun", [
    "swiftc",
    "-O",
    join(import.meta.dirname, "icons", "compose.swift"),
    "-o",
    compose,
  ]);

  const macPlate = (canvas) => Math.ceil((canvas * 0.805) / 2) * 2;

  async function render(look, canvas, plate, flags) {
    const scale = Math.max(1, Math.min(MAX_SCALE, Math.floor(MAX_RENDER / plate)));
    const raw = join(work, `${look}-${plate}@${scale}x.png`);
    const out = join(work, `${look}-${canvas}-${plate}${flags.join("")}.png`);
    // prettier-ignore
    run(ICTOOL, [
      document, "--export-image", "--output-file", raw, "--platform", "macOS",
      "--rendition", LOOKS[look], "--width", String(plate), "--height", String(plate),
      "--scale", String(scale),
    ]);
    run(compose, [raw, out, String(canvas), String(plate), ...flags]);
    return out;
  }

  const mac = {};
  for (const canvas of ICNS_CANVASES) {
    mac[canvas] = await render("night", canvas, macPlate(canvas), ["--shadow"]);
  }

  const iconset = join(work, "icon.iconset");
  await mkdir(iconset);
  for (const [name, canvas] of ICONSET) await copyFile(mac[canvas], join(iconset, name));
  run("iconutil", ["--convert", "icns", iconset, "--output", join(build, "icon.icns")]);

  await copyFile(mac[1024], join(build, "icon.png"));
  await copyFile(mac[256], join(resources, "icon.png"));
  await copyFile(
    await render("day", 1024, macPlate(1024), ["--shadow"]),
    join(build, "icon-day.png"),
  );
  await copyFile(
    await render("day", 256, macPlate(256), ["--shadow"]),
    join(resources, "icon-day.png"),
  );

  const ico = [];
  for (const size of ICO_SIZES) {
    ico.push([size, await readFile(await render("night", size, size, []))]);
  }
  await writeFile(join(build, "icon.ico"), icoFile(ico));

  const named = join(work, "Icon.icon");
  const compiled = join(work, "compiled");
  await cp(document, named, { recursive: true });
  await mkdir(compiled);
  // prettier-ignore
  run("xcrun", [
    "actool", named, "--compile", compiled, "--app-icon", "Icon", "--include-all-app-icons",
    "--enable-on-demand-resources", "NO", "--development-region", "en",
    "--target-device", "mac", "--minimum-deployment-target", "26.0", "--platform", "macosx",
    "--output-partial-info-plist", join(compiled, "partial.plist"),
  ]);
  await copyFile(join(compiled, "Assets.car"), join(build, "Assets.car"));
} finally {
  await rm(work, { recursive: true, force: true });
}

function run(command, args) {
  execFileSync(command, args, { stdio: ["ignore", "ignore", "inherit"] });
}

function icoFile(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  let offset = header.length;
  images.forEach(([size, png], i) => {
    const entry = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });

  return Buffer.concat([header, ...images.map(([, png]) => png)]);
}
