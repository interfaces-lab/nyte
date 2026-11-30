import { expect, test } from "./fixtures.ts";
import { openSettings } from "./ui.ts";

test.use({ chapter: "remote-access" });

test("Settings > Remote Access reads the server's own Tailscale node, off until turned on", async ({
  desktop,
}) => {
  const { page } = desktop;
  await openSettings(page, "Remote Access");

  const serve = page.getByRole("switch", { name: "Serve over Tailscale" });
  await expect(serve).not.toBeChecked();
  await expect(serve).toBeEnabled();
  await expect(page.getByText("Remote Address")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pair Device…" })).toHaveCount(0);
});
