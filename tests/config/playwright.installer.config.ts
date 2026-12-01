import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(".local/browsers");

/*
 * The shared-hosting installer journey (B03): the release installer from the
 * source checkout, the local uapi stand-in and the local MariaDB container
 * (node scripts/pnpm.mjs mariadb:prepare). Each test starts its own installer.
 */
export default defineConfig({
  testDir: "../installer",
  outputDir: "../../test-results",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 15_000 },
  use: { browserName: "chromium", trace: "off", screenshot: "off", video: "off" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 900 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
