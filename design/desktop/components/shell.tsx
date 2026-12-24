import { ShellFrame, ToolbarSettings } from "../kit/out/kit.js";

type Placement = "above" | "left" | "right" | "below";

/** Nyte's desktop window, drawn by the app's own components. */
export function Shell({
  placement = "left",
  navigation = "shown",
  workbench = "open",
  workbenchSide = "opposite",
  panes = "one",
  menu = "none",
  fullScreen = false,
}: {
  /** The window edge the sidebar lives on. Above and Below turn it into a bar. */
  readonly placement?: Placement;
  /** `hidden` is ⌘B. `peek` is the pointer at the edge while hidden. `list` is the bar's folder menu. */
  readonly navigation?: "shown" | "hidden" | "peek" | "list";
  readonly workbench?: "rail" | "icons" | "open" | "split" | "maximized";
  /** `opposite` keeps the workbench across from the sidebar. `right` leaves it where it is today. */
  readonly workbenchSide?: "opposite" | "right";
  readonly panes?: "one" | "beside" | "stacked";
  /** Opens the ⋯ menu on the bar, or on the focused pane. */
  readonly menu?: "none" | "bar" | "pane";
  readonly fullScreen?: boolean;
}) {
  return (
    <ShellFrame
      placement={placement}
      navigation={navigation}
      workbench={workbench}
      workbenchSide={workbenchSide}
      panes={panes}
      menu={menu}
      fullScreen={fullScreen}
    />
  );
}

/** The setting that picks the edge, as it would sit in Settings. */
export function PositionSetting({ placement = "left" }: { readonly placement?: Placement }) {
  return <ToolbarSettings placement={placement} />;
}
