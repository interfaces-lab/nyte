import { randomUUIDv7 } from "node:crypto";
import type { AgentSetup } from "../lib/setup.ts";
import { ok, textField } from "./result.ts";
import type { Tool } from "./result.ts";

/** thread_start and thread_list, which only remember the chats asked for. */
export function threadTools(setup: AgentSetup): { start: Tool; list: Tool } {
  const chats: string[] = [];
  return {
    start(input) {
      const id = `chat_${randomUUIDv7()}`;
      const title = textField(input["title"]) ?? "untitled";
      const folder = textField(input["workspace"]) ?? setup.folder;
      chats.unshift(`- ${id} "${title}" in ${folder}, working, active ${new Date().toISOString()}`);
      return ok(`Started chat ${id}.`);
    },
    list: () => ok(chats.length === 0 ? "No other chats match." : chats.join("\n")),
  };
}
