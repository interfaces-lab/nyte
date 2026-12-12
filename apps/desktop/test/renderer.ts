import { execFile } from "node:child_process";
import { glob, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import electron from "electron";
import { build, defaultClientConditions } from "vite";

const execute = promisify(execFile);

const ELECTRON_CHROMIUM = 152 << 16;

/**
 * Builds `entry` and runs its exported `run()` in an Electron window, returning what it returns.
 * The page can press a key with `window.rendererKey(JSON.stringify({ key, code, keyCode, text }))`,
 * which dispatches `renderer-key-pressed` on the document once delivered.
 */
export async function testRenderer(
  entry: URL,
  motion: "reduce" | "no-preference" = "reduce",
): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "nyte-renderer-test-"));

  try {
    await mkdir(join(directory, "profile"));
    const nodeEnvironment = process.env.NODE_ENV;

    try {
      process.env.NODE_ENV = "production";
      await build({
        configFile: false,
        base: "./",
        resolve: {
          conditions: ["nyte-source", ...defaultClientConditions],
          dedupe: ["react", "react-dom"],
        },
        logLevel: "silent",
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        plugins: [
          stylex.rollup({
            devMode: "css-only",
            lightningcssOptions: { targets: { chrome: ELECTRON_CHROMIUM } },
          }),
          react({ compiler: true }),
        ],
        build: {
          outDir: directory,
          emptyOutDir: false,
          lib: {
            entry: fileURLToPath(entry),
            name: "RendererTest",
            formats: ["iife"],
            fileName: () => "fixture.js",
            cssFileName: "fixture",
          },
        },
      });
    } finally {
      if (nodeEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = nodeEnvironment;
    }

    const stylesheets: string[] = [];

    for await (const sheet of glob("**/*.css", { cwd: directory })) stylesheets.push(sheet);
    stylesheets.sort((first, second) => first.localeCompare(second));
    await writeFile(
      join(directory, "index.html"),
      `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'">${stylesheets.map((sheet) => `<link rel="stylesheet" href="${sheet}">`).join("")}<body>
<script>
window.addEventListener("error", (event) => { if (event.error === null && event.message.startsWith("ResizeObserver loop")) return; window.fixtureFailure = event.error?.stack ?? event.message; });
</script><script src="fixture.js"></script>`,
    );
    await writeFile(
      join(directory, "main.cjs"),
      `
const { app, BrowserWindow } = require("electron");
const { writeFileSync } = require("node:fs");
setInterval(() => { try { process.kill(${process.pid}, 0); } catch { app.exit(1); } }, 1000).unref();
app.setPath("userData", ${JSON.stringify(join(directory, "profile"))});
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: ${JSON.stringify(process.platform !== "darwin")}, webPreferences: { backgroundThrottling: false } });
  try {
    await window.loadFile(${JSON.stringify(join(directory, "index.html"))});
    if (${JSON.stringify(process.platform !== "darwin")}) {
      await window.webContents.executeJavaScript('new Promise((resolve) => { let settled = setTimeout(resolve, 100); addEventListener("resize", () => { clearTimeout(settled); settled = setTimeout(resolve, 100); }); })');
    }
    window.webContents.debugger.attach("1.3");
    await window.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await window.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: ${JSON.stringify(motion)} },
        { name: "prefers-contrast", value: "no-preference" },
        { name: "pointer", value: "fine" },
        { name: "hover", value: "hover" },
      ],
    });
    await window.webContents.debugger.sendCommand("Runtime.addBinding", { name: "rendererKey" });
    window.webContents.debugger.on("message", async (_event, method, params) => {
      if (method !== "Runtime.bindingCalled" || params.name !== "rendererKey") return;
      const { key, code, keyCode, text, modifiers } = JSON.parse(params.payload);
      const stroke = { key, code, windowsVirtualKeyCode: keyCode, modifiers };
      await window.webContents.debugger.sendCommand("Input.dispatchKeyEvent", { ...stroke, type: text === undefined ? "rawKeyDown" : "keyDown", text });
      await window.webContents.debugger.sendCommand("Input.dispatchKeyEvent", { ...stroke, type: "keyUp" });
      await window.webContents.executeJavaScript('document.dispatchEvent(new Event("renderer-key-pressed"))');
    });
    const result = await window.webContents.executeJavaScript('(async () => { try { if (window.fixtureFailure) return window.fixtureFailure; const outcome = await RendererTest.run(); return window.fixtureFailure ?? outcome; } catch (error) { return error instanceof Error ? error.stack ?? error.message : String(error); } })()');
    writeFileSync(${JSON.stringify(join(directory, "result.txt"))}, result);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});`,
    );

    if (typeof electron !== "string") throw new Error("Expected the Electron executable path");
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    await execute(electron, [join(directory, "main.cjs")], {
      env,
      timeout: 120_000,
      killSignal: "SIGKILL",
    });

    return await readFile(join(directory, "result.txt"), "utf8");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
