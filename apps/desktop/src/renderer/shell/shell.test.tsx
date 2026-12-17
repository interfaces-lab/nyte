import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShellLayout } from "./layout.tsx";

describe("ShellLayout", () => {
  it("puts the switch and the bell at the sidebar's head, and only the toggle over the window", () => {
    const html = renderToStaticMarkup(
      <ShellLayout
        sidebarOpen
        onToggleSidebar={() => undefined}
        sidebarWidth={256}
        onSidebarWidthChange={() => undefined}
        onCloseAbout={() => undefined}
        mac
        codeSwitch={<span>Open in Nyte Code</span>}
        bell={<span>Needs You, 1 item</span>}
        sidebar={<div>Sidebar Content</div>}
      >
        <div>Main Content</div>
      </ShellLayout>,
    );

    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("<header");
    const order = [
      "Open in Nyte Code",
      "Needs You, 1 item",
      "Sidebar Content",
      "Main Content",
      "Hide sidebar",
    ].map((part) => html.indexOf(part));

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
        bell={<span>Needs You, 1 item</span>}
        sidebar={<div>Hidden Sidebar</div>}
      >
        <div>Full Width Main</div>
      </ShellLayout>,
    );

    expect(html).toContain("Show sidebar, a chat needs you");
    expect(html).toMatch(/inert=""[^>]*>(<[^>]+>)*Needs You, 1 item/);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("Full Width Main");
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("<header");
  });
});
