import type { ReactElement } from "react";
import {
  CODEMODE_TOOL,
  QUESTION_TOOL,
  SECRET_TOOLS,
  WEB_FETCH_TOOLS,
  WEB_SEARCH_TOOLS,
  readMcpCall,
} from "../presentation.ts";
import type { ToolCallDensity, ToolClass } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { EditCallView } from "./edit-call.tsx";
import { McpCallView } from "./mcp-call.tsx";
import { QuestionCallView } from "./question-call.tsx";
import { ScriptCallView } from "./script-call.tsx";
import { SecretCallView } from "./secret-call.tsx";
import { ShellCallView } from "./shell-call.tsx";
import { SubagentLineView } from "./subagent-call.tsx";
import { ToolLineView } from "./tool-line.tsx";
import { FetchCallView, SearchCallView } from "./web-call.tsx";

export interface ToolCallViewProps {
  readonly tool: StepToolData;
  readonly calls?: readonly StepToolData[];
  readonly cwd: string | undefined;
  readonly density: ToolCallDensity;
}

export function ToolCallView({
  tool,
  calls = [],
  cwd,
  density,
}: ToolCallViewProps): ReactElement {
  const { toolClass } = tool;

  switch (toolClass.kind) {
    case "delegate":
      return <SubagentLineView toolClass={toolClass} tool={tool} />;
    case "shell":
      return <ShellCallView tool={tool} toolClass={toolClass} cwd={cwd} density={density} />;
    case "edit":
      return <EditCallView tool={tool} toolClass={toolClass} cwd={cwd} density={density} />;
    case "custom":
      return <CustomCallView tool={tool} toolClass={toolClass} calls={calls} cwd={cwd} />;
    case "read":
    case "list":
      return <ToolLineView tool={tool} toolClass={toolClass} cwd={cwd} />;
  }
}

function CustomCallView({
  tool,
  toolClass,
  calls,
  cwd,
}: {
  readonly tool: StepToolData;
  readonly toolClass: Extract<ToolClass, { readonly kind: "custom" }>;
  readonly calls: readonly StepToolData[];
  readonly cwd: string | undefined;
}): ReactElement {
  const name = tool.step.name ?? "";

  if (SECRET_TOOLS.has(name)) {
    return <SecretCallView tool={tool} />;
  }

  if (name === QUESTION_TOOL || tool.step.tool?.kind === "ask") {
    return <QuestionCallView tool={tool} toolClass={toolClass} cwd={cwd} />;
  }

  if (name === CODEMODE_TOOL) {
    return <ScriptCallView tool={tool} calls={calls} />;
  }

  if (WEB_SEARCH_TOOLS.has(name)) {
    return <SearchCallView tool={tool} />;
  }

  if (WEB_FETCH_TOOLS.has(name) || tool.step.tool?.kind === "fetch") {
    return <FetchCallView tool={tool} />;
  }

  const mcp = readMcpCall(name, toolClass.label);

  if (mcp !== null) {
    return <McpCallView tool={tool} server={mcp.server} title={mcp.title} />;
  }

  return <ToolLineView tool={tool} toolClass={toolClass} cwd={cwd} />;
}
