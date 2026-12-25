import { createFileRoute } from "@tanstack/react-router";
import { MARK_PATH, MARK_VIEWBOX } from "~/components/brand/mark";
import { fixed } from "~/lib/cache";
import { appName } from "~/lib/shared";

export const Route = createFileRoute("/opengraph-image.png")({
  server: {
    handlers: {
      GET: async () => {
        const [{ ImageResponse }, { cardFonts, cardSize }] = await Promise.all([
          import("takumi-js/response"),
          import("./og/-design-card"),
        ]);

        return new ImageResponse(
          <div
            style={{
              display: "flex",
              width: "100%",
              height: "100%",
              padding: 72,
              justifyContent: "space-between",
              alignItems: "center",
              background: "linear-gradient(160deg, #1a1ac4 0%, #2222dd 55%, #3341ea 100%)",
              color: "#fff",
              fontFamily: "Geist Mono",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                height: "100%",
                maxWidth: 600,
              }}
            >
              <div style={{ fontSize: 30, fontWeight: 500 }}>{appName}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
                <div
                  style={{
                    fontSize: 56,
                    fontWeight: 500,
                    lineHeight: 1.08,
                    letterSpacing: "-0.03em",
                  }}
                >
                  Nyte is your foundation for building AI frameworks and agents.
                </div>
                <div style={{ fontSize: 26, color: "rgb(255 255 255 / 0.72)" }}>
                  Build locally, deploy anywhere.
                </div>
              </div>
            </div>
            <svg viewBox={MARK_VIEWBOX} width={340} height={340} fill="currentColor">
              <path d={MARK_PATH} />
            </svg>
          </div>,
          { ...cardSize, fonts: cardFonts(), headers: fixed },
        );
      },
    },
  },
});
