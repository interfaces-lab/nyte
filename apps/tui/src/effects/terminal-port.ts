import {
  createClipboard,
  createHostClipboard,
  createRendererClipboardAdapter,
} from "@opentui/core";
import type { CliRenderer } from "@opentui/core";
import open from "open";
import type { ProgramReports } from "../lib/program-reports.ts";
import { resumeCommand } from "../lib/program-resume.ts";
import type { Relaunch } from "../lib/program-resume.ts";
import { editInExternalEditor } from "../services/external-editor.ts";
import type { TerminalPort } from "./ports.ts";

/** The terminal's port over the renderer. Status and resume reports go through `reports`, which decides what to send. */
export function terminalPort(
  renderer: CliRenderer,
  options: { readonly reports: ProgramReports; readonly relaunch: Relaunch },
): TerminalPort & { dispose(): Promise<void> } {
  const clipboard = createClipboard({
    host: createHostClipboard(),
    terminal: createRendererClipboardAdapter(renderer),
  });

  return {
    setTitle: (title) => renderer.setTerminalTitle(title),
    programStatus: (status) => options.reports.status(status),
    programResume: (chat) => options.reports.resume(resumeCommand(options.relaunch, chat)),
    notify(title, body) {
      renderer.triggerNotification(body, title);
    },
    copy(text) {
      void clipboard
        .writeText(text.replaceAll("\0", ""), {
          destination: "all-available",
          selection: "clipboard",
        })
        .catch(() => undefined);
    },
    open(url) {
      void open(url).catch(() => undefined);
    },
    async edit(text) {
      await renderer.suspend();

      try {
        return await editInExternalEditor(text, null).catch(() => null);
      } finally {
        await renderer.resume();
        options.reports.regained();
        renderer.requestRender();
      }
    },
    dispose: () => clipboard.dispose(),
  };
}
