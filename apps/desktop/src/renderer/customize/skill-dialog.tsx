import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Input, Textarea } from "@nyte-ai/ui/input";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { intent } from "@nyte-ai/ui/surface-theme";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useMutation } from "../lib/use-mutation.ts";
import { customizeStyles as styles } from "./customize.stylex.ts";
import { newSkillTarget, shownPath, skillFile, skillNameProblem } from "./skill-places.ts";
import type { SkillAnchors, SkillGroup, SkillTarget } from "./skill-places.ts";

type NewSkillPlace = "folder" | "home";

/** Where New Skill can write: the places it knows the folder of, the chat's folder first. */
export function newSkillPlaces(
  groups: readonly SkillGroup[],
  anchors: SkillAnchors,
): { readonly place: NewSkillPlace; readonly target: SkillTarget }[] {
  return (["folder", "home"] as const).flatMap((place) => {
    const target = newSkillTarget(place, groups, anchors);

    return target === undefined ? [] : [{ place, target }];
  });
}

/**
 * New Skill: writes a SKILL.md with its front matter through `files.write`, refusing a skill that
 * is already there, then hands the file to `onCreated`, which opens it in the Editor.
 */
export function NewSkillDialog({
  connection,
  groups,
  anchors,
  onCreated,
  onClose,
}: {
  readonly connection: Connection;
  readonly groups: readonly SkillGroup[];
  readonly anchors: SkillAnchors;
  readonly onCreated: (path: string, root: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const places = newSkillPlaces(groups, anchors);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [place, setPlace] = useState<NewSkillPlace | undefined>(places[0]?.place);
  const [failure, setFailure] = useState<string | undefined>();
  const id = useId();
  const target = places.find((candidate) => candidate.place === place)?.target;
  const trimmed = name.trim();
  const problem = skillNameProblem(trimmed);
  const file = `${target?.skills ?? ""}/${trimmed === "" ? "name" : trimmed}/SKILL.md`;

  const create = useMutation({
    mutationFn: async (to: SkillTarget) => {
      await connection.call("files.write", {
        folder: to.base,
        path: `${to.skills}/${trimmed}/SKILL.md`,
        text: skillFile(trimmed, description),
        expect: "absent",
      });

      return to;
    },
    onSuccess: (to) => {
      onClose();
      onCreated(`${to.base}/${to.skills}/${trimmed}/SKILL.md`, `${to.base}/${to.skills}`);
    },
    onError: (error) =>
      setFailure(
        error instanceof ServerError && error.code === "conflict"
          ? `There's already a skill named ${trimmed} there.`
          : error.message,
      ),
  });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !create.isPending && onClose()}>
      <Dialog.Popup xstyle={styles.dialog} aria-busy={create.isPending}>
        <form
          noValidate
          {...props(styles.dialogBody)}
          onSubmit={(event) => {
            event.preventDefault();
            setFailure(undefined);

            if (problem === undefined && target !== undefined && !create.isPending) {
              create.mutate(target);
            }
          }}
        >
          <Dialog.Title>New Skill</Dialog.Title>
          <div {...props(styles.form)}>
            <div {...props(styles.stacked)}>
              <label htmlFor={`${id}-name`} {...props(text.base, styles.stackedLabel)}>
                Name
              </label>
              <Input
                id={`${id}-name`}
                variant="quiet"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder="release-notes"
                value={name}
                aria-invalid={trimmed !== "" && problem !== undefined}
                aria-describedby={`${id}-name-problem`}
                onValueChange={setName}
              />
              {trimmed !== "" && problem !== undefined && (
                <p id={`${id}-name-problem`} {...props(text.sm, styles.hint)}>
                  {problem}
                </p>
              )}
            </div>
            <div {...props(styles.stacked)}>
              <label htmlFor={`${id}-description`} {...props(text.base, styles.stackedLabel)}>
                When to use it
              </label>
              <Textarea
                id={`${id}-description`}
                variant="quiet"
                placeholder="Write release notes from the commits since the last tag."
                value={description}
                onChange={(event) => setDescription(event.currentTarget.value)}
              />
            </div>
            {places.length > 1 && (
              <div {...props(styles.stacked)}>
                <span id={`${id}-place`} {...props(text.base, styles.stackedLabel)}>
                  Save in
                </span>
                <ToggleGroup
                  aria-labelledby={`${id}-place`}
                  value={place === undefined ? [] : [place]}
                  onValueChange={(value: NewSkillPlace[]) => {
                    const [next] = value;

                    if (next !== undefined) setPlace(next);
                  }}
                >
                  <Toggle value="folder" size="sm">
                    This Folder
                  </Toggle>
                  <Toggle value="home" size="sm">
                    Home
                  </Toggle>
                </ToggleGroup>
              </div>
            )}
            {target !== undefined && (
              <p {...props(text.sm, styles.hint)}>{shownPath(`${target.base}/${file}`, anchors)}</p>
            )}
          </div>
          {failure !== undefined && (
            <p role="alert" {...props(text.base, intent.danger, styles.formError)}>
              {failure}
            </p>
          )}
          <div {...props(styles.footer)}>
            <span {...props(styles.spacer)} />
            <Dialog.Close render={<Button disabled={create.isPending}>Cancel</Button>} />
            <Button
              type="submit"
              variant="solid"
              tone="primary"
              loading={create.isPending}
              disabled={problem !== undefined || target === undefined}
              disabledReason={trimmed === "" ? undefined : problem}
            >
              Create and Open
            </Button>
          </div>
        </form>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
