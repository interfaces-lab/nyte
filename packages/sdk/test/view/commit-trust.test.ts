import { expect, test } from "vitest";
import type { Connection } from "../../src/connect/index.ts";
import { ServerError } from "../../src/server/client.ts";
import { offerTrust, trustForCommit } from "../../src/view/commit-trust.ts";

const checked = {
  folder: "/repo/mod",
  commit: ["filter own", "hook pre-commit"],
  push: ["hook pre-commit", "hook pre-push"],
  state: "s1",
};

function answering(answers: Record<string, () => unknown>, supported = true) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];

  const connection = {
    supports: () => supported,
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });

      return answers[method]?.();
    },
  };

  return {
    calls,
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the two calls trust takes.
    connection: connection as unknown as Pick<Connection, "call" | "supports">,
  };
}

const commit = { folder: "/repo/mod/src", stage: ["."], push: true } as const;

const trust = {
  folder: "/repo/mod",
  runs: ["filter own", "hook pre-commit", "hook pre-push"],
  state: "s1",
};

const refused = { tone: "error", text: "The commit didn’t go through." } as const;

test("a refused commit names each thing once and the folder that isn't trusted", async () => {
  const server = answering({ "git.check_commit": () => checked });

  expect(await offerTrust(server.connection, commit, "commit", refused)).toEqual({
    ...refused,
    detail:
      "Git would use the filter own, the hook pre-commit and the hook pre-push here, which the repository sets up. Nyte leaves that off until /repo/mod is trusted.",
    trust,
  });
  expect(server.calls).toEqual([{ method: "git.check_commit", params: commit }]);
});

test("a refusal that isn't about trust offers none", async () => {
  const offers = async (answer: () => unknown, stopped: "commit" | "push", supported = true) =>
    offerTrust(
      answering({ "git.check_commit": answer }, supported).connection,
      commit,
      stopped,
      refused,
    );

  expect(await offers(() => ({ ...checked, commit: [] }), "commit")).toBe(refused);
  expect(await offers(() => ({ ...checked, push: [] }), "push")).toBe(refused);
  expect(await offers(() => ({ commit: [], push: [], state: "s1" }), "commit")).toBe(refused);
  expect(await offers(() => checked, "commit", false)).toBe(refused);
  expect(
    await offers(() => {
      throw new ServerError("conflict", "Resolve and stage these conflicted files");
    }, "commit"),
  ).toBe(refused);
});

test("only the named folder is trusted, and only while the commit is the same", async () => {
  const same = answering({ "git.check_commit": () => checked });

  expect(await trustForCommit(same.connection, commit, trust)).toBeUndefined();
  expect(same.calls.map((call) => call.method)).toEqual([
    "git.check_commit",
    "workspace.trust",
    "git.check_commit",
  ]);
  expect(same.calls[1]?.params).toEqual({ folder: "/repo/mod", trusted: true });

  for (const now of [
    { ...checked, state: "s2" },
    { ...checked, commit: ["hook commit-msg"] },
    { ...checked, folder: "/repo" },
  ]) {
    const changed = answering({ "git.check_commit": () => now });

    expect(await trustForCommit(changed.connection, commit, trust)).toEqual({
      tone: "error",
      text: "Nothing was committed.",
      detail: "The files, the branch or what Git would run changed since.",
    });
    expect(changed.calls.map((call) => call.method)).toEqual(["git.check_commit"]);
  }

  const already = answering({
    "git.check_commit": () => ({ commit: [], push: [], state: "s1" }),
  });

  expect(await trustForCommit(already.connection, commit, trust)).toBeUndefined();
  expect(already.calls.map((call) => call.method)).toEqual(["git.check_commit"]);

  const failing = answering({
    "git.check_commit": () => checked,
    "workspace.trust": () => {
      throw new ServerError("internal", "the disk is full");
    },
  });

  expect(await trustForCommit(failing.connection, commit, trust)).toEqual({
    tone: "error",
    text: "Couldn’t trust /repo/mod, so nothing was committed.",
    detail: "the disk is full",
  });
});

test("trust is taken back when what would run changed while it was given", async () => {
  const answers = [checked, { commit: [], push: [], state: "s2" }];
  const server = answering({ "git.check_commit": () => answers.shift() });

  expect(await trustForCommit(server.connection, commit, trust)).toEqual({
    tone: "error",
    text: "Nothing was committed.",
    detail: "The files, the branch or what Git would run changed since.",
  });
  expect(server.calls.slice(1).map((call) => call.params)).toEqual([
    { folder: "/repo/mod", trusted: true },
    commit,
    { folder: "/repo/mod", trusted: false },
  ]);
});

test("what can't be read any more is neither trusted nor committed", async () => {
  const server = answering({
    "git.check_commit": () => {
      throw new ServerError("conflict", "Nyte can't tell what the filter own runs");
    },
  });

  expect(await trustForCommit(server.connection, commit, trust)).toEqual({
    tone: "error",
    text: "Nothing was committed.",
    detail: "Nyte can't tell what the filter own runs",
  });
  expect(server.calls).toHaveLength(1);
});
