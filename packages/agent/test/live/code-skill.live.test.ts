import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { extensionHost } from "@nyte-ai/sdk/server";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { startServer } from "@nyte-ai/sdk/server/testing";
import { CODE_SKILL_SECTION, codeExtension } from "../../src/extensions/code.ts";
import { harnessEngine } from "../../src/harness/engine.ts";
import { SERVER_START_MS, startRig } from "../rig.ts";
import type { Rig } from "../rig.ts";

const live = process.env["NYTE_LIVE"] === "1";
const TURN_MS = 5 * 60 * 1000;

const CHEAP = [
  { provider: "claude-code", model: /haiku/u },
  { provider: "codex-cli", model: /luna|mini/u },
] as const;

const MODULE = {
  "go.mod": "module example.com/g\n\ngo 1.24\n",
  "shape.go":
    "package g\n\ntype Shape interface {\n\tArea() float64\n}\n\nfunc Total(shapes []Shape) float64 {\n\tsum := 0.0\n\tfor _, s := range shapes {\n\t\tsum += s.Area()\n\t}\n\treturn sum\n}\n",
  "price.go": `package g

import "fmt"

// Price says what an order costs.
func Price(prices []int, coupon string, member bool) string {
	sum := 0
	for _, p := range prices {
		sum += p
	}
	discount := 0
	if member {
		discount += sum / 10
	}
	switch coupon {
	case "SPRING":
		discount += 500
	case "HALF":
		discount += sum / 2
	}
	if discount > sum {
		discount = sum
	}
	sum -= discount
	return fmt.Sprintf("%d.%02d", sum/100, sum%100)
}
`,
  "sub/use.go":
    'package sub\n\nimport "example.com/g"\n\nfunc Both() float64 {\n\treturn g.Total(nil) + g.Total(nil)\n}\n',
};

describe.runIf(live)("the code skill against the agents installed here", () => {
  const stopping = new AbortController();
  let scratch: string;
  let skill: string;
  let rig: Rig;
  let hosted: Promise<unknown>;
  let providers: ModelsProvider[];

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "nyte-code-skill-live-")));
    skill = join(scratch, "skills", "nyte-code", "SKILL.md");
    const running = await startServer();
    const home = dirname(dirname(running.engineSocket));

    rig = await startRig(
      (link) => [
        harnessEngine({
          link,
          sections: [CODE_SKILL_SECTION],
          idleMs: 4000,
          env: {
            ...process.env,
            NYTE_HOME: home,
            // WARNING: Codex runs commands in a zsh that reads the user's startup files, and one that puts an installed nyte on the PATH hides the server's own.
            ZDOTDIR: mkdtempSync(join(scratch, "zsh-")),
            PATH: `${join(home, "server", "bin")}${delimiter}${process.env["PATH"] ?? ""}`,
          },
        }),
      ],
      running,
    );
    const host = extensionHost();
    const worker = dial(rig.test.engineSocket, { extension: host.service });

    host.add(
      codeExtension(join(scratch, "skills", "nyte-code"), (next) => {
        host.add(next);
      }),
    );
    hosted = host.register(worker, stopping.signal).finally(() => worker.close());
    providers = await rig.published((published) =>
      CHEAP.every((cheap) => published.some((provider) => provider.id === cheap.provider)),
    );
    for await (const { skills } of rig.server.watch("catalog.watch", {}, { signal: rig.signal })) {
      if (skills.some((listed) => listed.path === skill)) break;
    }
  }, SERVER_START_MS + TURN_MS);

  afterAll(async () => {
    stopping.abort();
    await hosted;
    await rig?.stop();
    rmSync(scratch, { recursive: true, force: true });
  });

  test.each(CHEAP)(
    "$provider extracts with nyte code extract, then lists calls and renames",
    async (cheap) => {
      const listed = providers.find((provider) => provider.id === cheap.provider);
      const model = listed?.models.find((offered) => cheap.model.test(offered.id))?.id;

      expect(model, `${cheap.provider} lists a cheap model`).toBeDefined();
      const folder = mkdtempSync(join(scratch, "chat-"));

      for (const [name, text] of Object.entries(MODULE)) {
        mkdirSync(dirname(join(folder, name)), { recursive: true });
        writeFileSync(join(folder, name), text);
      }
      const { chat, events } = await rig.newChat({
        model: { provider: cheap.provider, id: model ?? "" },
        thinking: "low",
        folder,
      });

      const first = await rig.ask(
        chat,
        events,
        "In price.go, extract the lines of Price that work out and take off the discount into a function named discounted.",
      );
      const read = first.landed.some((line) => line.includes(skill));

      console.log(
        `${cheap.provider} (${model ?? ""}), asked to extract, ${read ? "after reading" : "without reading"} the skill:\n${first.landed.join("\n")}`,
      );
      expect(first.run.status, first.run.error).toBe("completed");
      expect(first.landed.some((line) => line.includes("nyte code extract"))).toBe(true);
      expect(first.landed.some((line) => line.includes("edits in 1 file made"))).toBe(true);
      expect(readFileSync(join(folder, "price.go"), "utf8")).toContain("func discounted(");

      const second = await rig.ask(
        chat,
        events,
        "Run nyte code calls on Total, then rename Total to Added with nyte code rename. Reply with only the names of the functions that called it.",
      );

      console.log(`${cheap.provider}, asked who calls and to rename:\n${second.landed.join("\n")}`);
      expect(second.run.status, second.run.error).toBe("completed");
      expect(
        second.landed.some(
          (line) => line.startsWith("tool ok:") && line.includes("sub/use.go:6:11 in Both: "),
        ),
      ).toBe(true);
      expect(second.landed.at(-1)).toContain("Both");
      expect(readFileSync(join(folder, "shape.go"), "utf8")).toContain("func Added(");
      expect(readFileSync(join(folder, "sub", "use.go"), "utf8")).toContain("g.Added(nil)");
    },
    2 * TURN_MS,
  );
});
