import type { Shell } from "../ui/shell.ts";
import type { EditorSession, OpenFile } from "./session.ts";

/** Whether the Browser tab can show a file. */
export function opensInBrowser(name: string): boolean {
  return /\.html?$/i.test(name);
}

/** Saves a file's unsaved text, then shows the file in a Browser tab. */
export async function openInBrowser(
  file: OpenFile,
  session: EditorSession,
  shell: Shell,
): Promise<void> {
  if (file.unsaved) await session.save(file.path);

  shell.openBrowserTab(file.path);
}
