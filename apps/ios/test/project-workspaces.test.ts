import { describe, expect, it } from "vitest";
import { workspaceProject } from "../src/composer/project-workspaces.ts";

const WORKSPACES = [
  { id: "project", isolation: null },
  { id: "copy", isolation: { source: "project", branch: "feature" } },
];

describe("workspaceProject", () => {
  it("uses the host's worktree ownership to resolve a chat's project", () => {
    expect(workspaceProject("copy", WORKSPACES)).toBe("project");
    expect(workspaceProject("project", WORKSPACES)).toBe("project");
  });

  it("keeps ownership when the source project is absent from the catalog", () => {
    expect(workspaceProject("copy", WORKSPACES.slice(1))).toBe("project");
  });

  it("preserves unknown workspaces while the saved catalog is unavailable", () => {
    expect(workspaceProject("unknown", WORKSPACES)).toBe("unknown");
    expect(workspaceProject("copy", [])).toBe("copy");
  });
});
