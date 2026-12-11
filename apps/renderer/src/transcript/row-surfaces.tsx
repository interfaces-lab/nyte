import { props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";
import { Marker, MarkerContent } from "@nyte-ai/ui/marker";
import { intent } from "@nyte-ai/ui/surface-theme";
import { markerStyles } from "./activity.stylex.ts";

export interface StatusMarkerProps
  extends Pick<ComponentProps<"div">, "role" | "title" | "children"> {
  readonly variant?: "default" | "destructive" | "retrying";
}

export function StatusMarker({
  variant = "default",
  role,
  title,
  children,
}: StatusMarkerProps): ReactElement {
  return (
    <Marker
      role={role}
      title={title}
      {...props(
        variant === "retrying" ? markerStyles.retrying : markerStyles.default,
        variant === "destructive" && intent.danger,
      )}
    >
      {variant === "retrying" ? (
        <MarkerContent {...props(markerStyles.shimmer)}>{children}</MarkerContent>
      ) : (
        children
      )}
    </Marker>
  );
}
