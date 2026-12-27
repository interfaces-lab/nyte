type Input = Readonly<Record<string, unknown>>;

interface Conversion {
  readonly name: string;
  readonly input?: (input: Input) => Input;
}

const DELEGATE: Conversion = {
  name: "delegate",
  input: ({ prompt, task, title, background }) => ({ title, task: task ?? prompt, background }),
};

const SHELL: Conversion = {
  name: "shell",
  input: ({ command, cwd, background }) => ({ command, cwd, background }),
};

const READ: Conversion = { name: "Read" };

const EDIT: Conversion = {
  name: "Edit",
  input: ({ path, old, new: text, content, edits, all }) =>
    edits === undefined
      ? { path, old, new: text ?? content, all }
      : { path, ...(singleEdit(edits) ?? { edits }) },
};

const CONVERSIONS: Readonly<Record<string, Conversion>> = {
  bash: SHELL,
  shell: SHELL,
  run_command: SHELL,
  read: READ,
  read_file: READ,
  edit: EDIT,
  edit_file: EDIT,
  write: EDIT,
  write_file: EDIT,
  create: DELEGATE,
  task: DELEGATE,
  delegate: DELEGATE,
  await: { name: "await", input: nameChat },
  stop: { name: "stop", input: nameChat },
  read_agent: { name: "read_agent", input: nameChat },
  send: {
    name: "send",
    input: ({ chat, session, text, prompt }) => ({ chat: chat ?? session, text: text ?? prompt }),
  },
  job: {
    name: "job",
    input: ({ id, action, stop }) => ({ id, stop: stop ?? (action === "stop" ? true : undefined) }),
  },
};

/** Gives a call from a chat the name and fields the tool has today; an unknown tool keeps its own. */
export function convertCall(name: string, input: Input): { name: string; input: Input } {
  const conversion = CONVERSIONS[name];
  const current = conversion?.name ?? name.replaceAll(/[^\w-]/gu, "_");
  return { name: `mcp__nyte__${current}`, input: conversion?.input?.(input) ?? input };
}

function singleEdit(edits: unknown): Input | undefined {
  if (!Array.isArray(edits) || edits.length !== 1) return undefined;
  const { oldText: old, newText }: { oldText?: unknown; newText?: unknown } = edits[0];
  return { old, new: newText };
}

function nameChat({ chat, session, timeout }: Input): Input {
  return { chat: chat ?? session, timeout };
}
