import type { Extension } from "@nyte-ai/sdk/server";

const AUTOMATIC = "agents.autoupdate";

export function agentUpdatesExtension(onAutomatic: (on: boolean) => void): Extension {
  return {
    manifest: {
      name: "agents",
      title: "Agents",
      description: "Keeps Claude Code and Codex up to date on the server's computer.",
      settings: [
        {
          id: AUTOMATIC,
          title: "Update agents automatically",
          description:
            "Installs a release of Claude Code or Codex once it has been out for a day, while no chat uses an agent.",
          page: "models",
          section: "Agent Updates",
          type: "switch",
          default: false,
        },
      ],
    },
    settings: (values) => onAutomatic(values[AUTOMATIC] === true),
  };
}
