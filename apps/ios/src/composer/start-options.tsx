import { AccessibilityInfo, Keyboard } from "react-native";
import { router } from "expo-router";
import { Button, HStack, Host, Image, Menu, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  truncationMode,
} from "@expo/ui/swift-ui/modifiers";
import { chatModelChoice, supportedThinkingLevel } from "@nyte-ai/sdk/view";
import { useTheme, space, sizes, iconSizes } from "../ui/theme.ts";
import { useStartChoice } from "./drafts.ts";
import { ChipRule, ModelChip } from "./model-chip.tsx";
import { projectName } from "./projects.ts";
import type { Projects } from "./projects.ts";
import { chosenModel, modelChipLabel, useModels } from "./remote-models.ts";

/**
 * The model and thinking a new chat starts with: the one picked here for it, else the server's
 * default, the one Settings shows under New Agents. Choosing a model here is for this chat alone,
 * as on the desktop, and leaves that default as it is.
 */
export function useStartOptions() {
  const models = useModels();
  const [picked] = useStartChoice();
  const choice = chatModelChoice(
    models.kind === "ready" ? models.defaults : undefined,
    picked ?? {},
  );
  const option = chosenModel(models, choice).option;

  return {
    model: choice.model,
    thinking:
      option === undefined ? choice.thinking : supportedThinkingLevel(option, choice.thinking),
    label: modelChipLabel(models, choice),
  };
}

export type StartOptions = ReturnType<typeof useStartOptions>;

/**
 * New Agent's controls above the composer's input: the project it starts in, then the model and its
 * thinking, which open the model sheet. The project takes the room it needs and truncates its
 * name before the model's.
 */
export function NewAgentOptions({ projects, start }: { projects: Projects; start: StartOptions }) {
  return (
    <>
      <ProjectChip projects={projects} />
      <ChipRule />
      <ModelChip
        label={start.label}
        onPress={() => {
          Keyboard.dismiss();
          router.push({ pathname: "/model", params: { start: "1" } });
        }}
      />
    </>
  );
}

function ProjectChip({ projects }: { projects: Projects }) {
  const theme = useTheme();
  const ready = projects.kind === "ready" ? projects : undefined;
  const choices = ready?.available ?? [];
  const chosen = ready?.chosen;
  const label = projectLabel(projects);

  return (
    <Host matchContents style={projectHost}>
      <Menu
        label={
          <HStack spacing={space.glyphLabel}>
            <Image
              systemName="folder"
              size={iconSizes.chip}
              modifiers={[foregroundStyle(theme.secondaryLabel)]}
            />
            <Text
              modifiers={[
                font({ textStyle: "subheadline", weight: "medium" }),
                foregroundStyle(theme.secondaryLabel),
                lineLimit(1),
                truncationMode("middle"),
              ]}
            >
              {label}
            </Text>
            <Image
              systemName="chevron.down"
              size={iconSizes.chevron}
              modifiers={[foregroundStyle(theme.tertiaryLabel)]}
            />
          </HStack>
        }
        modifiers={[
          buttonStyle("plain"),
          frame({ minHeight: sizes.target, maxWidth: sizes.projectChipMaxWidth }),
          accessibilityLabel(`Project, ${label}`),
          disabled(choices.length === 0),
        ]}
      >
        {choices.map((project) => (
          <Button
            key={project.id}
            label={projectName(project)}
            systemImage={project.id === chosen?.id ? "checkmark" : undefined}
            onPress={() => {
              ready?.choose(project.id);
              AccessibilityInfo.announceForAccessibility(`Project ${projectName(project)}`);
            }}
          />
        ))}
      </Menu>
    </Host>
  );
}

function projectLabel(projects: Projects): string {
  switch (projects.kind) {
    case "loading":
      return "Loading\u2026";
    case "failed":
      return "No Folders";
    case "ready":
      return projects.chosen === undefined ? "No Folders" : projectName(projects.chosen);
    default: {
      const exhaustive: never = projects;

      return exhaustive;
    }
  }
}

const projectHost = { flexShrink: 1, minWidth: 0 } as const;
