import { spawn } from "node:child_process";
import { copyFileSync } from "node:fs";
copyFileSync("node_modules/alpinejs/dist/cdn.min.js", "web/alpine.js");
const worker = spawn(
  "wrangler",
  [
    "dev",
    "--local",
    "--ip",
    "127.0.0.1",
    "--port",
    "8787",
    "--var",
    "LOCAL_MOCK:1",
    "--test-scheduled",
  ],
  { stdio: "inherit" },
);
const tick = setInterval(async () => {
  try {
    const r = await fetch("http://127.0.0.1:8787/cdn-cgi/handler/scheduled");
    if (!r.ok) console.error("Scheduler", r.status);
    await r.text();
  } catch (e) {
    console.error(e.message);
  }
}, 15000);
worker.on("exit", (code) => {
  clearInterval(tick);
  process.exitCode = code ?? 0;
});
