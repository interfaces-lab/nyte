import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode, Ref } from "react";
import { ToastProvider } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { AboutDialog } from "./about-dialog.tsx";
import type { AppInfo } from "./about-dialog.tsx";
import { shellChromeStyles } from "./shell-chrome.stylex.ts";
import { Titlebar } from "./titlebar.tsx";
import type { TitlebarProps } from "./titlebar.tsx";

export interface ShellChromeProps extends TitlebarProps {
  readonly rootRef?: Ref<HTMLDivElement>;
  readonly sidebar?: ReactNode;
  readonly banner?: ReactNode;
  readonly about?: AppInfo;
  readonly appIcon?: string;
  readonly onCloseAbout?: () => void;
  readonly children: ReactNode;
}

export function ShellChrome({
  rootRef,
  sidebar,
  banner,
  about,
  appIcon,
  onCloseAbout,
  children,
  sidebarOpen,
  desktop = true,
  ...titlebar
}: ShellChromeProps): ReactElement {
  return (
    <TooltipProvider>
      <ToastProvider>
        <div ref={rootRef} data-nyte-shell {...props(shellChromeStyles.shell)}>
          <Titlebar sidebarOpen={sidebarOpen} desktop={desktop} {...titlebar} />
          <div {...props(shellChromeStyles.stage)}>
            {sidebar}
            <main
              {...props(
                shellChromeStyles.surface,
                desktop && shellChromeStyles.card,
                desktop && !sidebarOpen && shellChromeStyles.cardSidebarHidden,
              )}
            >
              {banner}
              {children}
            </main>
          </div>
          {about !== undefined && onCloseAbout !== undefined && (
            <AboutDialog info={about} icon={appIcon} onClose={onCloseAbout} />
          )}
        </div>
      </ToastProvider>
    </TooltipProvider>
  );
}
