import { useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ResourcesCatalog, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { ListLoading, matchesSearch, PageToolbar, ReadFailure } from "./list-parts.tsx";
import { OptionSelect } from "./rows.tsx";
import { NewSkillDialog, newSkillPlaces } from "./skill-dialog.tsx";
import { SkillList } from "./skill-list.tsx";
import { skillGroups } from "./skill-places.ts";
import type { SkillAnchors } from "./skill-places.ts";

const NO_FOLDER = "";

/** The Skills page of Settings: home's skills, and a picked folder's, each opening in the editor. */
export function SkillsPage({
  connection,
  workspaces,
}: {
  readonly connection: Connection;
  readonly workspaces: readonly WorkspacesWorkspace[];
}): ReactElement {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(NO_FOLDER);
  const [creating, setCreating] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const folders = workspaces.filter((workspace) => workspace.exists);
  const folder = folders.find((workspace) => workspace.path === picked)?.path;
  const term = search.trim();

  const catalog = useSnapshotFeed<ResourcesCatalog>(
    `catalog.watch:${folder ?? "~"}#${String(attempt)}`,
    (signal) =>
      connection.watch("catalog.watch", folder === undefined ? {} : { folder }, { signal }),
    [connection, folder],
  );

  const ready = catalog.status === "ready" ? catalog.data : undefined;
  const anchors: SkillAnchors = { home: ready?.home, folder };
  const allGroups = ready === undefined ? [] : skillGroups(ready.skills);

  const open = (path: string): void => {
    void getShellBridge()
      .openPath(path)
      .catch((cause: unknown) =>
        toast.add({
          type: "error",
          title: "Couldn't open the skill",
          description: errorMessage(cause),
        }),
      );
  };

  return (
    <>
      <PageToolbar
        start={
          <OptionSelect
            label="Folder"
            options={[
              { value: NO_FOLDER, label: "No Folder" },
              ...folders.map((workspace) => ({ value: workspace.path, label: workspace.name })),
            ]}
            value={folder ?? NO_FOLDER}
            onValueChange={setPicked}
          />
        }
        label="Search Skills"
        search={search}
        onSearch={setSearch}
        action={
          <Button
            variant="solid"
            tone="primary"
            icon="plus"
            disabled={newSkillPlaces(allGroups, anchors).length === 0}
            disabledReason={ready === undefined ? undefined : "Nyte doesn't know where to save it."}
            onClick={() => setCreating(true)}
          >
            New Skill…
          </Button>
        }
      />
      {catalog.status === "error" ? (
        <ReadFailure
          title={"Couldn\u2019t list skills."}
          message={catalog.message}
          onRetry={() => setAttempt((was) => was + 1)}
        />
      ) : ready === undefined ? (
        <ListLoading />
      ) : (
        <SkillList
          connection={connection}
          groups={skillGroups(
            ready.skills.filter((skill) => matchesSearch(term, [skill.name, skill.description])),
          )}
          anchors={anchors}
          trusted={ready.trusted}
          term={term}
          onOpen={open}
        />
      )}
      {creating && (
        <NewSkillDialog
          connection={connection}
          groups={allGroups}
          anchors={anchors}
          onCreated={open}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}
