import { Keyboard } from "react-native";
import { router } from "expo-router";
import { sessionMark, sessionTitle, taskEnded } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import type { SFSymbol } from "expo-symbols";
import { GlassButton } from "../ui/glass-button.tsx";
import { useActiveChat } from "./active-chat.tsx";

/** The dock's pill of subagents still running, opening a native menu of them. Hidden at zero. */
export function AgentsPill() {
  const running = useActiveChat().children.filter((child) => !taskEnded(sessionMark(child)));

  if (running.length === 0) return null;

  return (
    <GlassButton
      label={running.length === 1 ? "1 Agent" : `${String(running.length)} Agents`}
      systemImage="diamond"
      menu={running.map((child) => ({
        key: child.id,
        label: sessionTitle(child),
        systemImage: taskSymbol(sessionMark(child)),
        onPress: () => {
          Keyboard.dismiss();
          router.push(`/chat/${child.id}`);
        },
      }))}
    />
  );
}

function taskSymbol(task: TaskState): SFSymbol {
  switch (task) {
    case "waiting":
      return "hand.raised.fill";
    case "retrying":
      return "arrow.clockwise";
    case "working":
    case "background":
      return "ellipsis.circle";
    case "failed":
      return "exclamationmark.circle";
    case "done":
      return "checkmark.circle";
    default: {
      const exhaustive: never = task;

      return exhaustive;
    }
  }
}
