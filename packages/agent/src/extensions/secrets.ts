import { randomUUIDv7 } from "node:crypto";
import type { Extension } from "@nyte-ai/sdk/server";
import { toolInput } from "../read.ts";

const SECRET_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["name", "label", "reason"],
  properties: {
    name: {
      type: "string",
      pattern: "^[A-Za-z_][A-Za-z0-9_]*$",
      description: "Such as GITHUB_TOKEN; it names the file.",
    },
    label: { type: "string", minLength: 1, description: "A title, such as GitHub token." },
    reason: { type: "string", minLength: 1, description: "What you need it for, in one sentence." },
    url: { type: "string", description: "A page where the owner can get it." },
  },
} as const;

export const secretsExtension = (): Extension => ({
  manifest: {
    name: "secrets",
    title: "Secrets",
    description: "Lets agents ask the owner for API keys and passwords without seeing them.",
    tools: [
      {
        name: "request_secret",
        title: "Ask for a secret",
        kind: "ask",
        subject: "label",
        description:
          "Ask the owner for one API key, token or password instead of asking in chat. Answers with the path of a file only the owner can read that holds it; you never see the value. Read the file only in the command that needs it, and never print it.",
        input: SECRET_INPUT,
      },
    ],
  },
  async tool({ chat, run, input }, { server, signal }) {
    const { name, label, reason, url } = toolInput(input, SECRET_INPUT);
    const err = (output: string) => ({ output, outcome: "error" as const });
    for await (const act of server.watch(
      "activity.notify",
      {
        id: `${run}/secret_${randomUUIDv7()}`,
        app: "secrets",
        state: "blocked",
        kind: "secret",
        title: label,
        msg: reason,
        url,
        chat,
        run,
        actions: [{ id: "decline", label: "Decline" }],
      },
      { signal },
    )) {
      if (act.action !== undefined && act.action !== "") {
        return err(`The owner declined to share ${label}.`);
      }
      if (act.text === undefined || act.text === "") return err("The owner gave no value.");
      const { path } = await server.call(
        "secrets.put",
        { name, value: act.text, ...(act.days === undefined ? {} : { days: act.days }) },
        { signal },
      );
      return { output: `The owner gave ${label}. It is in ${path}.` };
    }
    if (signal.aborted) return { output: "Stopped before the owner answered.", outcome: "stopped" };
    return err("The request was withdrawn before the owner answered.");
  },
});
