import { useLocalSearchParams } from "expo-router";
import { ProjectScreen } from "../../../../inbox/projects-screen.tsx";
import { parseWorkspaceId } from "../../../../inbox/project-route.ts";
import { NotFound } from "../../../../ui/not-found.tsx";
import { firstParam } from "../../../../ui/route-params.ts";

export default function Project() {
  const workspace = parseWorkspaceId(firstParam(useLocalSearchParams<{ id: string }>().id));

  if (workspace === undefined) {
    return <NotFound title="Project not found" description="This project doesn’t exist." />;
  }

  return <ProjectScreen workspace={workspace} />;
}
