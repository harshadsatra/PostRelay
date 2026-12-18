import { defineConfig } from "@playwright/test";
const state = ".wrangler/test-" + Date.now();
export default defineConfig({
  testMatch: "**/*.e2e.ts",
  workers: 2,
  expect: { timeout: 12000 },
  timeout: 60000,
  // The calendar creates every media type. Run it after the single-format
  // checks so their local queues contain only the fixtures they created.
  projects: [
    { name: "studio", testIgnore: ["**/calendar.e2e.ts", "**/bulk.e2e.ts"] },
    {
      name: "calendar",
      testMatch: "**/calendar.e2e.ts",
      dependencies: ["studio"],
    },
    { name: "bulk", testMatch: "**/bulk.e2e.ts", dependencies: ["calendar"] },
  ],
  use: { baseURL: "http://127.0.0.1:8799", channel: "chrome" },
  webServer: {
    command: `cp node_modules/alpinejs/dist/cdn.min.js web/alpine.js && wrangler d1 migrations apply DB --local --persist-to ${state} && wrangler dev --local --persist-to ${state} --port 8799 --ip 127.0.0.1 --test-scheduled --var LOCAL_MOCK:1`,
    url: "http://127.0.0.1:8799/api/me",
  },
});
