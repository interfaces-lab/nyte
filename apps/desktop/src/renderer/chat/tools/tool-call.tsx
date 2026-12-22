import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { PLAN_TOOL, QUESTION_TOOL, SECRET_TOOL } from "@nyte-ai/sdk/view";
import type { ToolClass, ToolPart } from "@nyte-ai/sdk/view";
import { EditCallView } from "./edit-call.tsx";
import { McpCallView } from "./mcp-call.tsx";
import { PlanCallView } from "./plan-call.tsx";
import { QuestionCallView } from "./question-call.tsx";
import { ScriptCallView } from "./script-call.tsx";
import { SecretCallView } from "./secret-call.tsx";
import { ShellCallView } from "./shell-call.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { SubagentLineView } from "./subagent-call.tsx";
import { ToolLineView } from "./tool-line.tsx";
import { FetchCallView, SearchCallView } from "./web-call.tsx";

/**
 * One tool call in a step group, drawn by the view for its kind of tool. `calls` are the calls a
 * script call made, which its card lists. An edit of several files shows one line per file.
 */
export function ToolCallView({
  call,
  calls = [],
  cwd,
}: {
  call: ToolPart;
  calls?: readonly ToolPart[];
  cwd: string | undefined;
}): ReactElement {
  const toolClass = call.class;

  switch (toolClass.kind) {
    case "shell":
      return <ShellCallView call={call} toolClass={toolClass} cwd={cwd} />;
    case "edit":
      return <EditCallsView call={call} toolClass={toolClass} cwd={cwd} />;
    case "delegate":
      return <SubagentLineView toolClass={toolClass} call={call} />;
    case "script":
      return <ScriptCallView call={call} calls={calls} />;
    case "mcp":
      return <McpCallView call={call} server={toolClass.server} title={toolClass.title} />;
    case "custom":
      return <CustomCallView call={call} toolClass={toolClass} cwd={cwd} />;
    case "pending":
    case "read":
    case "list":
    case "search":
      return <ToolLineView call={call} toolClass={toolClass} cwd={cwd} />;
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}

function EditCallsView({
  call,
  toolClass,
  cwd,
}: {
  readonly call: ToolPart;
  readonly toolClass: Extract<ToolClass, { readonly kind: "edit" }>;
  readonly cwd: string | undefined;
}): ReactElement {
  if (call.edits.length < 2) {
    return <EditCallView call={call} toolClass={toolClass} cwd={cwd} />;
  }

  return (
    <div {...props(toolCardStyles.stack)}>
      {call.edits.map((edit) => (
        <EditCallView
          key={edit.path}
          call={{ ...call, edits: [edit] }}
          toolClass={{ kind: "edit", path: edit.path }}
          cwd={cwd}
        />
      ))}
    </div>
  );
}

function CustomCallView({
  call,
  toolClass,
  cwd,
}: {
  readonly call: ToolPart;
  readonly toolClass: Extract<ToolClass, { readonly kind: "custom" }>;
  readonly cwd: string | undefined;
}): ReactElement {
  switch (call.name) {
    case QUESTION_TOOL:
      return <QuestionCallView call={call} toolClass={toolClass} cwd={cwd} />;
    case "web_search":
      return <SearchCallView call={call} />;
    case "web_fetch":
      return <FetchCallView call={call} />;
    case SECRET_TOOL:
      return <SecretCallView call={call} />;
    case PLAN_TOOL:
      return <PlanCallView call={call} toolClass={toolClass} cwd={cwd} />;
    default:
      return <ToolLineView call={call} toolClass={toolClass} cwd={cwd} />;
  }
}
