import type { ExtensionsMCPServer, ExtensionsMCPView } from "@nyte-ai/sdk/server";

/** What `mcp.add` takes back for a server `mcp.watch` showed: its config, without how it is doing. */
export function mcpServerConfig(view: ExtensionsMCPView): ExtensionsMCPServer {
  const { state: _state, error: _error, tools: _tools, ...config } = view;

  return config;
}

/** How a server is started, as one line: its URL, or its command and arguments. */
export function mcpLaunchLine(view: ExtensionsMCPView): string {
  if (view.url !== undefined) return view.url;

  return [view.command ?? "", ...(view.args ?? [])].filter((part) => part !== "").join(" ");
}
