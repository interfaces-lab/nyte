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

interface ToolCallViewProps {
  readonly call: ToolPart;
  readonly calls?: readonly ToolPart[];
  readonly cwd: string | undefined;
}

export function ToolCallView(view: ToolCallViewProps): ReactElement {
  const { call, cwd } = view;

  if (call.class.kind === "edit" || call.edits.length === 0) return <CallView {...view} />;

  return (
    <div {...props(toolCardStyles.stack)}>
      <CallView {...view} />
      <EditedFiles call={{ ...call, phase: "ok" }} cwd={cwd} />
    </div>
  );
}

function CallView({ call, calls = [], cwd }: ToolCallViewProps): ReactElement {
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
      <EditedFiles call={call} cwd={cwd} />
    </div>
  );
}

function EditedFiles({
  call,
  cwd,
}: {
  readonly call: ToolPart;
  readonly cwd: string | undefined;
}): ReactElement[] {
  return call.edits.map((edit, index) => (
    <EditCallView
      key={`${edit.path}:${String(index)}`}
      call={{ ...call, edits: [edit] }}
      toolClass={{ kind: "edit", path: edit.path }}
      cwd={cwd}
    />
  ));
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
