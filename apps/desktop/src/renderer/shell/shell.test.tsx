import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShellLayout } from "./layout.tsx";

const ACTIONS = {
  expanded: [<span key="switch">Window switch</span>],
  compact: <span>Window menu</span>,
};

describe("ShellLayout", () => {
  it("puts the window switch at the sidebar's head, and only the toggle over the window", () => {
    const html = renderToStaticMarkup(
      <ShellLayout
        sidebarOpen
        onToggleSidebar={() => undefined}
        sidebarWidth={256}
        onSidebarWidthChange={() => undefined}
        onCloseAbout={() => undefined}
        mac
        sidebarActions={ACTIONS}
        sidebar={<div>Sidebar Content</div>}
      >
        <div>Main Content</div>
      </ShellLayout>,
    );

    const order = ["Window switch", "Sidebar Content", "Main Content", "Hide sidebar"].map((part) =>
      html.indexOf(part),
    );

    expect(order[0]).toBeGreaterThan(-1);
    expect(order).toEqual(order.toSorted((left, right) => left - right));
  });

  it("hides the sidebar's head with it, and marks the toggle when a chat waits", () => {
    const html = renderToStaticMarkup(
      <ShellLayout
        sidebarOpen={false}
        onToggleSidebar={() => undefined}
        sidebarWidth={256}
        onSidebarWidthChange={() => undefined}
        onCloseAbout={() => undefined}
        mac
        attention
        sidebarActions={ACTIONS}
        sidebar={<div>Hidden Sidebar</div>}
      >
        <div>Full Width Main</div>
      </ShellLayout>,
    );

    expect(html).toContain("Show sidebar, a chat needs you");
    expect(html).toMatch(/inert=""[^>]*>(<[^>]+>)*Window switch/);

    const dot =
      /<span aria-hidden="true" class="([^"]*)"><\/span>/.exec(html)?.[1]?.split(" ") ?? [];
    const primary = props(intent.primary).className?.split(" ") ?? [];

    expect(dot).toEqual(expect.arrayContaining(primary));
  });
});
