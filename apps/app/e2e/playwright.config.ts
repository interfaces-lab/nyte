import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
import process from "node:process";
import { E2E_ORIGIN } from "./server/address.ts";

const CI = process.env.CI !== undefined && process.env.CI !== "";

export default defineConfig({
  testDir: resolve(import.meta.dirname, "web"),
  outputDir: resolve(import.meta.dirname, "test-results"),
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  maxFailures: CI ? 8 : 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: { baseURL: E2E_ORIGIN, trace: "on-first-retry", screenshot: "only-on-failure" },
  projects: [{ name: "web" }],
});
