export interface Agent {
  name: string;
  logo: string;
  tiled: boolean;
}

export const AGENTS = {
  nyte: { name: "Nyte", logo: "/icon.svg", tiled: false },
  claude: { name: "Claude Code", logo: "/agent-logos/claude.svg", tiled: true },
  codex: { name: "Codex", logo: "/agent-logos/codex.svg", tiled: true },
  opencode: { name: "OpenCode", logo: "/agent-logos/opencode.svg", tiled: true },
} as const satisfies Record<string, Agent>;

export type AgentId = keyof typeof AGENTS;

export function AgentMark({ agent, size = "sm" }: { agent: AgentId; size?: "sm" | "md" }) {
  const { logo, tiled } = AGENTS[agent];
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center overflow-clip rounded-xs ring-1 ring-black/8 ring-inset ${size === "sm" ? "size-3.5" : "size-4.5"} ${tiled ? "bg-white" : ""}`}
    >
      <img src={logo} alt="" className={tiled ? "size-3/4" : "size-full"} />
    </span>
  );
}
