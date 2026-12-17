import { createFileRoute } from "@tanstack/react-router";
import type { googleFonts } from "takumi-js/helpers";
import { MOON } from "~/components/landing/hero-5/ascii-moon";
import { appName } from "~/lib/shared";

const size = { width: 1200, height: 630 };

let fonts: ReturnType<typeof googleFonts> | undefined;

export const Route = createFileRoute("/opengraph-image.png")({
  server: {
    handlers: {
      GET: async () => {
        const [{ googleFonts }, { ImageResponse }] = await Promise.all([
          import("takumi-js/helpers"),
          import("takumi-js/response"),
        ]);

        const loadedFonts = (fonts ??= googleFonts([{ name: "Geist Mono", weight: [400, 500] }]));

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
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                flexShrink: 0,
                fontSize: 19,
                lineHeight: 1.25,
              }}
            >
              {MOON.map((row, index) => (
                <div key={index} style={{ display: "flex", whiteSpace: "pre" }}>
                  {row}
                </div>
              ))}
            </div>
          </div>,
          { ...size, fonts: await loadedFonts },
        );
      },
    },
  },
});
