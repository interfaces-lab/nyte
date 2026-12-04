import type { ModelInfo } from "@nyte-ai/sdk";
import { AccessibilityInfo } from "react-native";
import { css, html } from "react-strict-dom";
import { Host } from "@expo/ui";
import { Button, HStack, Image, Menu, Text } from "@expo/ui/swift-ui";
import { buttonStyle, disabled, font, foregroundStyle, frame } from "@expo/ui/swift-ui/modifiers";
import { useHost } from "../computers/host-context.tsx";
import { useDefaultModel } from "../settings/agent-defaults.ts";
import { Bar } from "../ui/layout.tsx";
import { MenuPicker } from "../ui/menu-picker.tsx";
import { useTheme, space, sizes, iconSizes } from "../ui/theme.ts";
import { projectName } from "./projects.ts";
import type { Projects } from "./projects.ts";
import { useModelCatalog } from "./remote-models.ts";
import { supportedThinkingLevel, THINKING_LABELS, thinkingLevelsFor } from "./thinking.ts";

/**
 * The model and thinking level a new chat starts with. They are the host's agent defaults, the
 * ones Settings shows under New Agents, so a choice here carries to the next new chat.
 */
export function useStartOptions() {
  const client = useHost().client;
  const catalog = useModelCatalog(client).catalog;
  const { defaults, model } = useDefaultModel();

  return {
    models: catalog.kind === "ready" ? catalog.models : [],
    model,
    thinking: model === undefined ? undefined : supportedThinkingLevel(model, defaults.thinking),
    chooseModel: defaults.chooseModel,
    chooseThinking: defaults.chooseThinking,
  };
}

export type StartOptions = ReturnType<typeof useStartOptions>;

/** New Agent's line above the composer: the project on the left, the model and thinking on the right. */
export function StartOptionsBar({ projects, start }: { projects: Projects; start: StartOptions }) {
  return (
    <Bar justify="between">
      <ProjectMenu projects={projects} />
      <html.div style={styles.trailing}>
        <ModelMenu start={start} />
        <ThinkingMenu start={start} />
      </html.div>
    </Bar>
  );
}

function ProjectMenu({ projects }: { projects: Projects }) {
  const theme = useTheme();
  const ready = projects.kind === "ready" ? projects : undefined;
  const choices = ready?.available ?? [];
  const chosen = ready?.chosen;
  const label = projectLabel(projects);

  return (
    <Host matchContents style={host}>
      <Menu
        label={
          <HStack spacing={space.control}>
            <Image
              systemName="folder.fill"
              size={iconSizes.status}
              modifiers={[foregroundStyle(theme.link)]}
            />
            <Text
              modifiers={[
                font({ textStyle: "body", weight: "semibold" }),
                foregroundStyle(chosen === undefined ? theme.link : theme.label),
              ]}
            >
              {label}
            </Text>
            <Image
              systemName="chevron.down"
              size={iconSizes.chevron}
              modifiers={[foregroundStyle(theme.secondaryLabel)]}
            />
          </HStack>
        }
        modifiers={[
          buttonStyle("plain"),
          frame({ minHeight: sizes.target }),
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
      return "Loading Projects\u2026";
    case "failed":
      return "No Projects";
    case "ready":
      if (projects.chosen !== undefined) return projectName(projects.chosen);

      return projects.available.length === 0 ? "No Projects" : "Choose Project";
    default: {
      const exhaustive: never = projects;

      return exhaustive;
    }
  }
}

function ModelMenu({ start }: { start: StartOptions }) {
  const chosen = start.model;

  if (chosen === undefined || start.models.length === 0) return null;

  return (
    <MenuPicker
      label="Model"
      value={modelKey(chosen)}
      choices={start.models.map((model) => ({ value: modelKey(model), label: model.name }))}
      onChange={(key) => {
        const model = start.models.find((candidate) => modelKey(candidate) === key);

        if (model !== undefined) start.chooseModel(model);
      }}
    />
  );
}

function ThinkingMenu({ start }: { start: StartOptions }) {
  const levels = thinkingLevelsFor(start.model);

  if (start.thinking === undefined || levels.length < 2) return null;

  return (
    <MenuPicker
      label="Thinking"
      value={start.thinking}
      choices={levels.map((level) => ({
        value: level,
        label: `Thinking ${THINKING_LABELS[level]}`,
      }))}
      onChange={(level) => start.chooseThinking(start.model, level)}
    />
  );
}

function modelKey(model: ModelInfo): string {
  return JSON.stringify([model.ref.provider, model.ref.id]);
}

const host = { height: sizes.target } as const;

const styles = css.create({
  trailing: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.gutter,
    flexShrink: 1,
    minWidth: 0,
  },
});
