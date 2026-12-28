import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { makeRepo, SERVER_START_MS, startServer } from "../../src/server/testing.ts";
import type { TestRepo, TestServer } from "../../src/server/testing.ts";
import type { WorkspaceFilesChange } from "../../src/server/client.ts";
import { listings, wholeListing } from "../../src/view/whole-listing.ts";

let rig: TestServer;
let repo: TestRepo;
const packages = Array.from({ length: 30 }, (_, at) => `pkg${String(at).padStart(2, "0")}/`);
const sources = packages.flatMap((folder) =>
  Array.from({ length: 100 }, (_, at) => `${folder}file${String(at).padStart(3, "0")}.ts`),
);

beforeAll(async () => {
  repo = makeRepo();
  repo.write(".gitignore", "build/\n");
  repo.write("build/kept.js", "kept");
  repo.write("build/out.js", "built");
  repo.git("add", "-f", "build/kept.js");
  for (const path of sources) repo.write(path, "x");
  rig = await startServer();
}, SERVER_START_MS);

afterAll(async () => {
  await rig?.stop();
});

describe("listings", () => {
  test("a large folder is listed from the top first, then whole", async () => {
    const seen: WorkspaceFilesChange[] = [];

    for await (const listing of listings(rig.server, repo.dir)) seen.push(listing);

    expect(seen.length).toBeGreaterThan(1);
    expect(seen[0]?.partial).toBe(true);
    expect(seen[0]?.files).toEqual(expect.arrayContaining([".gitignore", ...packages]));
    expect(seen.at(-1)?.partial).toBeUndefined();
  });

  test("the whole listing has every path, with one a rule names but git tracks among the files", async () => {
    const listing = await wholeListing(rig.server, repo.dir);

    expect(listing.root).toBe(repo.dir);
    expect(listing.files).toEqual(
      [".gitignore", "build/", "build/kept.js", ...packages, ...sources].toSorted(),
    );
    expect(listing.ignored).toEqual(["build/out.js"]);
  });
});
