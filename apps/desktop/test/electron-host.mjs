import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app, BrowserWindow } from "electron";

// WARNING: without this, a hidden window's page runs at background priority and stalls on a busy machine.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.on("window-all-closed", () => undefined);

async function press(webContents, { key, code, keyCode, text, modifiers }) {
  const { debugger: devtools } = webContents;
  const stroke = { key, code, windowsVirtualKeyCode: keyCode, modifiers };

  await devtools.sendCommand("Input.dispatchKeyEvent", {
    ...stroke,
    type: text === undefined ? "rawKeyDown" : "keyDown",
    text,
  });
  await devtools.sendCommand("Input.dispatchKeyEvent", { ...stroke, type: "keyUp" });
  await webContents.executeJavaScript('document.dispatchEvent(new Event("renderer-key-pressed"))');
}

async function shoot(webContents, name) {
  const { data } = await webContents.debugger.sendCommand("Page.captureScreenshot");

  await writeFile(join(process.env.NYTE_SHOTS, `${name}.png`), data, "base64");
  await webContents.executeJavaScript('document.dispatchEvent(new Event("renderer-shot-taken"))');
}

async function run({ path, motion }) {
  const shots = process.env.NYTE_SHOTS !== undefined;
  const window = new BrowserWindow({
    show: false,
    ...(shots ? { width: 1160, height: 760 } : {}),
    webPreferences: { backgroundThrottling: false, partition: crypto.randomUUID() },
  });
  const { webContents } = window;
  const { debugger: devtools } = webContents;

  try {
    await window.loadFile(process.env.NYTE_FIXTURES);
    devtools.attach("1.3");
    await devtools.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await devtools.sendCommand("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: motion },
        { name: "prefers-contrast", value: "no-preference" },
        { name: "pointer", value: "fine" },
        { name: "hover", value: "hover" },
      ],
    });
    await devtools.sendCommand("Runtime.addBinding", { name: "rendererKey" });
    await devtools.sendCommand("Runtime.addBinding", { name: "rendererMouse" });
    if (shots) await devtools.sendCommand("Runtime.addBinding", { name: "rendererShot" });
    devtools.on("message", (_event, method, params) => {
      if (method !== "Runtime.bindingCalled") return;
      if (params.name === "rendererShot") void shoot(webContents, params.payload);
      else if (params.name === "rendererMouse") {
        void devtools.sendCommand("Input.dispatchMouseEvent", JSON.parse(params.payload));
      } else void press(webContents, JSON.parse(params.payload));
    });

    return { output: await webContents.executeJavaScript(`runFixture(${JSON.stringify(path)})`) };
  } catch (error) {
    return { error: error.stack };
  } finally {
    window.destroy();
  }
}

// WARNING: don't await this at the top level. Electron is ready only once this module has loaded.
void app.whenReady().then(() => {
  process.on("disconnect", () => app.exit());
  process.on(
    "message",
    ({ id, ...fixture }) => void run(fixture).then((reply) => process.send({ id, ...reply })),
  );
  process.send("ready");
});
