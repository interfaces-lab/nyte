import { expect, test } from "vitest";
import { argumentToken } from "./composer-suggestion-menu.ts";
import { commandFromListed, commandOptions, parsePluginCommand } from "./plugin-command.ts";

test("listed options complete the whole argument by value or label in manifest order", () => {
  const options = [
    { value: "night blue", label: "Midnight", description: "Dark" },
    { value: "mint", label: "Green" },
  ];
  const command = commandFromListed({
    name: "theme",
    description: "Switch",
    source: "appearance",
    takes_text: true,
    completes: true,
    options,
  });
  expect(command.takesText).toBe(true);
  const commands = [command];
  const text = "/theme MI";
  const token = argumentToken(
    { text, selectionStart: text.length, selectionEnd: text.length },
    commands,
  );
  if (token?.kind !== "argument") throw new Error("expected argument token");
  expect(commandOptions(commands, token.command, token.query)).toEqual(options);
  const match = commandOptions(commands, token.command, "NiG")?.[0];
  expect(match).toEqual(options[0]);
  expect(parsePluginCommand(text.slice(0, token.start) + match?.value, commands)).toEqual({
    name: "theme",
    argument: "night blue",
  });
  expect(commandOptions(commands, "theme", "blue")).toEqual([]);
});

test("text commands wait for input even without a hint and skip the argument menu", () => {
  const command = commandFromListed({
    name: "note",
    source: "notes",
    description: "Write",
    takes_text: true,
  });
  expect(command.takesText).toBe(true);
  expect(
    argumentToken({ text: "/note ", selectionStart: 6, selectionEnd: 6 }, [command]),
  ).toBeUndefined();
});
