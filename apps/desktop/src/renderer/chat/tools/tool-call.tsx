import type { ReactElement } from "react";
import type { ToolMessage } from "./tool-words.ts";
import { EditCallView } from "./edit-call.tsx";
import { ShellCallView } from "./shell-call.tsx";
import { SubagentLineView } from "./subagent-call.tsx";
import { ToolLineView } from "./tool-line.tsx";

export function ToolCallView({
  message,
  cwd,
}: {
  message: ToolMessage;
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
    case "read":
    case "list":
      return <ToolLineView message={message} toolClass={toolClass} cwd={cwd} />;
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}
