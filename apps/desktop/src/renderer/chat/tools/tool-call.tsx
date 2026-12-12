import type { ReactElement } from "react";
import type { ToolMessage } from "@nyte-ai/sdk/view";
import { EditCallView } from "./edit-call.tsx";
import { ScriptCallView } from "./script-call.tsx";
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
  const { state } = message;
  const toolClass = state.class;

  switch (toolClass.kind) {
    case "shell":
      return <ShellCallView message={message} toolClass={toolClass} cwd={cwd} />;
    case "edit":
      return <EditCallView message={message} toolClass={toolClass} cwd={cwd} />;
    case "delegate":
      return <SubagentLineView toolClass={toolClass} message={message} />;
    case "custom":
      if (toolClass.label === "codemode") return <ScriptCallView message={message} calls={calls} />;

      if (state.name === "web_search") return <SearchCallView message={message} />;

      if (state.name === "web_fetch") return <FetchCallView message={message} />;

      return <ToolLineView message={message} toolClass={toolClass} cwd={cwd} />;
    case "read":
    case "list":
      return <ToolLineView message={message} toolClass={toolClass} cwd={cwd} />;
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}
