import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { backgroundAsk, backgroundByParent, rowMark } from "@nyte-ai/sdk/view";
import { Sidebar } from "./sidebar.tsx";

const AT = new Date(Date.UTC(2026, 4, 15, 11, 0, 0)).toISOString();

function makeChat(id: IdChat, overrides: Partial<ChatsRow> = {}): ChatsRow {
  return { id, title: `Chat ${id}`, created_at: AT, updated_at: AT, sequence: "1", ...overrides };
}

const HANDLERS = {
  onNewChat: vi.fn(),
  onOpenSearch: vi.fn(),
  onOpenFolder: vi.fn(),
  onSelectChat: vi.fn(),
  onSelectDraft: vi.fn(),
  onDeleteDraft: vi.fn(),
  onPinChat: vi.fn(),
  onArchiveChat: vi.fn(),
  onDeleteChat: vi.fn(),
  onRenameChat: vi.fn(),
  onCheckForUpdates: vi.fn(),
  onOpenExternal: vi.fn(),
};

describe("rowMark", () => {
  test("takes the chat's own ask or retry, then waiting subagents, its run or failure, working subagents, then done", () => {
    expect(rowMark("working", { working: 0, waiting: 2 })).toBe("waiting");
    expect(rowMark("retrying", { working: 0, waiting: 2 })).toBe("retrying");
    expect(rowMark("working", { working: 2, waiting: 0 })).toBe("working");
    expect(rowMark("waiting", { working: 3, waiting: 0 })).toBe("waiting");
    expect(rowMark("failed", { working: 1, waiting: 1 })).toBe("waiting");
    expect(rowMark("failed", { working: 1, waiting: 0 })).toBe("failed");
    expect(rowMark("done", { working: 1, waiting: 0 })).toBe("background");
    expect(rowMark("done")).toBe("done");
  });

  test("counts each parent's subagents that are still going, waiting before working", () => {
    const chats = [
      makeChat("c_parent", { status: "completed" }),
      makeChat("c_a", { parent: "c_parent", status: "running" }),
      makeChat("c_b", { parent: "c_parent", status: "running" }),
      makeChat("c_c", { parent: "c_parent", status: "completed" }),
      makeChat("c_d", { parent: "c_other", status: "queued" }),
      makeChat("c_side", { parent: "c_other", status: "running", side: true }),
    ];

    const counts = backgroundByParent(chats, new Set<IdChat>(["c_b"]));

    expect(counts.get("c_parent")).toEqual({ working: 1, waiting: 1 });
    expect(counts.get("c_other")).toEqual({ working: 1, waiting: 0 });
    expect(backgroundAsk("waiting", counts.get("c_parent"))).toBe(
      "Waiting for you in the background",
    );
    expect(backgroundAsk("background", counts.get("c_other"))).toBeUndefined();
  });
});

describe("Sidebar subagents", () => {
  test("keeps subagents off the list and marks the parent whose own run ended", () => {
    const render = (blocked: ReadonlySet<IdChat>): string =>
      renderToStaticMarkup(
        <TooltipProvider>
          <Sidebar
            chats={[
              makeChat("c_parent", { title: "Context menu polish", status: "completed" }),
              makeChat("c_child", {
                title: "Audit context menus",
                parent: "c_parent",
                status: "running",
              }),
            ]}
            blockedChatIds={blocked}
            mac
            {...HANDLERS}
          />
        </TooltipProvider>,
      );

    const working = render(new Set());
    const waiting = render(new Set<IdChat>(["c_child"]));

    expect(working).toContain("Context menu polish");
    expect(working).not.toContain("Audit context menus");
    expect(working).toContain('aria-label="Running in background"');
    expect(waiting).toContain('aria-label="Waiting for you"');
    expect(waiting).toContain("Waiting for you in the background");
    expect(waiting).not.toContain("Audit context menus");
  });

  test("a parent still running shows the waiting mark when its subagent asks, not when a message is queued", () => {
    const render = (child: Partial<ChatsRow>, blocked: ReadonlySet<IdChat>): string =>
      renderToStaticMarkup(
        <TooltipProvider>
          <Sidebar
            chats={[
              makeChat("c_parent", { title: "Tighten lint config", status: "running" }),
              makeChat("c_child", {
                title: "Audit lint rules",
                parent: "c_parent",
                status: "running",
                ...child,
              }),
            ]}
            blockedChatIds={blocked}
            mac
            {...HANDLERS}
          />
        </TooltipProvider>,
      );

    const asked = render({}, new Set<IdChat>(["c_child"]));
    const queued = render({ waiting: 1 }, new Set());

    expect(asked).toContain('aria-label="Waiting for you"');
    expect(asked).toContain("Waiting for you in the background");
    expect(asked).not.toContain('aria-label="Working"');
    expect(queued).toContain('aria-label="Working"');
    expect(queued).not.toContain("Waiting for you");
  });
});
