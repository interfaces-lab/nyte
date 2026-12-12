import { useLocalSearchParams } from "expo-router";
import { ChangedFilesScreen } from "../../changes/changed-files-screen.tsx";
import { changesScope } from "../../changes/changes-scope.ts";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";

export default function ChangedFiles() {
  const params = useLocalSearchParams<{
    id: string;
    path?: string;
    before?: string;
    after?: string;
    oldBlob?: string;
    newBlob?: string;
  }>();
  const chat = firstParam(params.id);
  const path = firstParam(params.path);

  if (chat === undefined || chat === "") {
    return <NotFound title="Chat not found" description="This chat doesn’t exist." />;
  }

  const scope = changesScope({
    path,
    before: firstParam(params.before),
    after: firstParam(params.after),
    oldBlob: firstParam(params.oldBlob),
    newBlob: firstParam(params.newBlob),
  });

  return (
    <ChangedFilesScreen
      key={JSON.stringify(scope)}
      chat={chat}
      scope={scope}
      path={scope.kind === "edit" || path === "" ? undefined : path}
    />
  );
}
