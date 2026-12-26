import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, keyframes, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";

const EDGE_FADE = "24px";

const edgeFades = keyframes({
  "0%": { maskImage: `linear-gradient(to left, transparent, black ${EDGE_FADE})` },
  "5%, 95%": {
    maskImage: `linear-gradient(to right, transparent, black ${EDGE_FADE}, black calc(100% - ${EDGE_FADE}), transparent)`,
  },
  "100%": { maskImage: `linear-gradient(to right, transparent, black ${EDGE_FADE})` },
});

const styles = create({
  strip: {
    animationName: edgeFades,
    animationTimeline: "scroll(self inline)",
    animationFillMode: "both",
    display: "flex",
    minWidth: 0,
    overflowX: "auto",
    overflowY: "hidden",
    overscrollBehaviorX: "contain",
    scrollbarWidth: "none",
    scrollPaddingInline: EDGE_FADE,
    scrollBehavior: {
      default: "smooth",
      "@media (prefers-reduced-motion: reduce)": "auto",
    },
    WebkitAppRegion: "no-drag",
  },
  content: { display: "flex", alignItems: "center", gap: space.s0_5, flexShrink: 0 },
});

export function keepChosenShown(strip: HTMLElement | null): (() => void) | undefined {
  if (strip === null) return undefined;

  const observer = new ResizeObserver(() => {
    const chosen = strip.querySelector('[aria-selected="true"], [aria-pressed="true"]');

    (chosen?.closest("[data-strip-item]") ?? chosen)?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  });

  observer.observe(strip);

  return () => observer.disconnect();
}

export function keepShown(item: HTMLElement | null): (() => void) | undefined {
  if (item === null) return undefined;

  const observer = new ResizeObserver(() =>
    item.scrollIntoView({ block: "nearest", inline: "nearest" }),
  );

  observer.observe(item);

  return () => observer.disconnect();
}

export function ScrollStrip({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <div
      ref={keepChosenShown}
      data-scroll-strip=""
      {...props(styles.strip)}
      onWheel={(event) => {
        if (event.deltaX === 0) {
          event.currentTarget.scrollBy({ left: event.deltaY, behavior: "instant" });
        }
      }}
    >
      <div {...props(styles.content)}>{children}</div>
    </div>
  );
}
