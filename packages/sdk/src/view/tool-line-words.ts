import {
  condensedCommand,
  customTool,
  delegateSubject,
  tidyPath,
  toolNoun,
  toolVerbs,
} from "./tool-words.ts";
import type { ToolTense } from "./tool-words.ts";
import type { ToolClass } from "./work-to-messages.ts";

/**
 * A tool call's line in words, "Read src/app.ts", "Ran npm test" or "app.ts read": its verb in
 * the call's tense, the path, command or agent it acted on, and the noun a verbless line ends with
 * so the tool stays named.
 */
export interface ToolLineWords {
  readonly verb: string | undefined;
  readonly subject: string | undefined;
  /** The subject is a path or a command, which a line sets in mono. */
  readonly code: boolean;
  readonly noun: string | undefined;
}

/** Reads {@linkcode ToolLineWords} for a call, its paths and commands relative to `cwd`. */
export function toolLineWords(
  toolClass: ToolClass,
  tense: ToolTense,
  cwd: string | undefined,
): ToolLineWords {
  const verb = tense === "none" ? undefined : toolVerbs(toolClass)[tense];
  const noun = tense === "none" ? toolNoun(toolClass) : undefined;

  switch (toolClass.kind) {
    case "custom": {
      const tool = customTool(toolClass.label);
      const named =
        tool.name === undefined
          ? undefined
          : `${tool.name}${tool.server === undefined ? "" : ` · ${tool.server}`}`;

      return tense === "none"
        ? { verb: named ?? toolClass.label, subject: undefined, code: false, noun: undefined }
        : { verb, subject: named ?? tool.detail, code: false, noun: undefined };
    }
    case "delegate":
      return { verb, subject: delegateSubject(toolClass), code: false, noun };
    case "shell":
      return { verb, subject: condensedCommand(toolClass.command, cwd), code: true, noun };
    case "read":
    case "list":
    case "edit":
      return { verb, subject: tidyPath(toolClass.path, cwd), code: true, noun };
  }
}

/** The line as one phrase, as a screen reader says it. */
export function toolLineText(words: ToolLineWords): string {
  return [words.verb, words.subject, words.noun].filter((part) => part !== undefined).join(" ");
}
