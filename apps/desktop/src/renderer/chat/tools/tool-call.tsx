import type { ReactElement } from "react";
import { QUESTION_TOOL, SECRET_TOOL, readMcpCall } from "@nyte-ai/sdk/view";
import type { ToolClass, ToolMessage } from "@nyte-ai/sdk/view";
import { EditCallView } from "./edit-call.tsx";
import { McpCallView } from "./mcp-call.tsx";
import { QuestionCallView } from "./question-call.tsx";
import { ScriptCallView } from "./script-call.tsx";
import { SecretCallView } from "./secret-call.tsx";
import { ShellCallView } from "./shell-call.tsx";
import { SubagentLineView } from "./subagent-call.tsx";
import { ToolLineView } from "./tool-line.tsx";
import { FetchCallView, SearchCallView } from "./web-call.tsx";

export function ToolCallView({
  message,
  calls = [],
  cwd,
}: {
  message: ToolMessage;
  calls?: readonly ToolMessage[];
  cwd: string | undefined;
}): ReactElement {
  const toolClass = message.state.class;

  switch (toolClass.kind) {
    case "shell":
      return <ShellCallView message={message} toolClass={toolClass} cwd={cwd} />;
    case "edit":
      return <EditCallView message={message} toolClass={toolClass} cwd={cwd} />;
    case "delegate":
      return <SubagentLineView toolClass={toolClass} message={message} />;
    case "custom":
      return <CustomCallView message={message} toolClass={toolClass} calls={calls} cwd={cwd} />;
    case "read":
    case "list":
      return <ToolLineView message={message} toolClass={toolClass} cwd={cwd} />;
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}

function CustomCallView({
  message,
  toolClass,
  calls,
  cwd,
}: {
  readonly message: ToolMessage;
  readonly toolClass: Extract<ToolClass, { readonly kind: "custom" }>;
  readonly calls: readonly ToolMessage[];
  readonly cwd: string | undefined;
}): ReactElement {
  const name = message.state.name;

  if (toolClass.label === "codemode") return <ScriptCallView message={message} calls={calls} />;

  switch (name) {
    case QUESTION_TOOL:
      return <QuestionCallView message={message} toolClass={toolClass} cwd={cwd} />;
    case "web_search":
      return <SearchCallView message={message} />;
    case "web_fetch":
      return <FetchCallView message={message} />;
    case SECRET_TOOL:
      return <SecretCallView message={message} />;
    default: {
      const mcp = readMcpCall(name, toolClass.label);

      return mcp === null ? (
        <ToolLineView message={message} toolClass={toolClass} cwd={cwd} />
      ) : (
        <McpCallView message={message} server={mcp.server} title={mcp.title} />
      );
    }
  }
}
