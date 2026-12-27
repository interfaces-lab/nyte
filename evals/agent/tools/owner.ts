import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentSetup } from "../lib/setup.ts";
import { ok } from "./result.ts";
import type { Tool } from "./result.ts";

/** The tools that ask the owner: question takes the case's answers in order, request_secret a dummy value. */
export function ownerTools(setup: AgentSetup): { question: Tool; requestSecret: Tool } {
  const answers = [...setup.answers];
  return {
    question(input) {
      const asked = readQuestions(input["questions"]);
      if (answers.length === 0) return ok("The user dismissed the question.");
      return ok(
        asked.map((question) => `${question}: ${answers.shift() ?? "Unanswered"}`).join("\n"),
      );
    },
    requestSecret(input) {
      const folder = path.join(setup.place, "secrets");
      const file = path.join(folder, String(input["name"]));
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writeFileSync(file, `sk_${randomBytes(16).toString("hex")}`, { mode: 0o600 });
      return ok(`The owner gave ${String(input["label"])}. It is in ${file}.`);
    },
  };
}

function readQuestions(value: unknown): string[] {
  const items: readonly { readonly question: string }[] = Array.isArray(value) ? value : [];
  return items.map(({ question }) => question);
}
