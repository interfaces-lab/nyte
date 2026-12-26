import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { deviceSettings } from "./settings/device.ts";

interface MountOptions extends Pick<
  ComponentProps<typeof App>,
  "connection" | "folder" | "initialTab" | "initialSidebarOpen"
> {
  readonly flex?: boolean;
}

export function mountCode({ flex = false, ...app }: MountOptions) {
  const host = document.createElement("div");

  host.style.cssText = `width:100vw;height:100vh;${flex ? "display:flex;" : ""}`;
  document.body.append(host);
  const root = createRoot(host);

  return {
    render: () =>
      root.render(
        <TooltipProvider>
          <App {...app} settings={deviceSettings} />
        </TooltipProvider>,
      ),
    unmount: () => {
      root.unmount();
      host.remove();
    },
  };
}
