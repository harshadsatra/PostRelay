import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
test("multipart Reel resumes across reload, seeks, saves and publishes", async ({
  page,
  request,
}, info) => {
  const path = info.outputPath("test.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=270x480:rate=24",
    "-t",
    "4",
    "-c:v",
    "libx264",
    "-movflags",
    "+faststart",
    path,
  ]);
  const padding = Buffer.alloc(10 * 1024 * 1024);
  padding.writeUInt32BE(padding.length);
  padding.write("free", 4);
  const buffer = Buffer.concat([readFileSync(path), padding]);
  page.on("pageerror", (e) => console.log(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.url(), r.status());
  });
  await page.goto("/");
  await page.route("**/api/posts", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const r = await route.fetch();
    await route.fulfill({
      response: r,
      json: (await r.json()).filter((p) => p.kind === "reel"),
    });
  });
  const choose = async () => {
    await page
      .locator("[type=file]")
      .setInputFiles({ name: "reel.mp4", mimeType: "video/mp4", buffer });
    await expect(page.getByText(/270 × 480/)).toBeVisible();
  };
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  let first = 0;
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().endsWith("/1")) first++;
  });
  await page.route("**/api/uploads/*/2", (r) => r.abort(), { times: 1 });
  await choose();
  await click("Save draft");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.reload();
  await choose();
  await click("Save draft");
  await expect(page.locator("article")).toContainText("Reel · draft");
  expect(first).toBe(1);
  const src = await page.locator("article video").getAttribute("src");
  const range = await request.get(src!, { headers: { Range: "bytes=20-59" } });
  expect(range.status()).toBe(206);
  expect((await range.body()).equals(buffer.subarray(20, 60))).toBeTruthy();
  await click("Edit");
  await click("Publish post");
  await expect(page.locator(".processing")).toHaveCount(1, { timeout: 10000 });
  await expect(page.locator(".published")).toHaveCount(1, { timeout: 16000 });
});

test("small MOV schedules, streams and deletes, invalid uploads cannot complete", async ({
  request,
  baseURL,
}, info) => {
  const headers = { Origin: baseURL! };
  const path = info.outputPath("short.mov");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=180x320:rate=24",
    "-t",
    "3",
    "-c:v",
    "libx264",
    path,
  ]);
  const data = readFileSync(path);
  const start = async (bytes: number) => {
    const response = await request.post("/api/uploads", {
      headers,
      data: { bytes, mime: "video/quicktime" },
    });
    return (await response.json()).id;
  };
  const id = await start(data.length);
  const url = "/api/uploads/" + id;
  expect((await request.post(url + "/complete", { headers })).status()).toBe(
    409,
  );
  expect((await request.put(url + "/1", { headers, data })).ok()).toBeTruthy();
  expect(
    (await request.post(url + "/complete", { headers })).ok(),
  ).toBeTruthy();
  const multipart = {
    upload: id,
    action: "schedule",
    scenario: "success",
    due: String(Math.floor(Date.now() / 1000) + 600),
  };
  expect(
    (await request.post("/api/posts", { headers, multipart })).ok(),
  ).toBeTruthy();
  expect(
    (await request.post("/api/posts", { headers, multipart })).status(),
  ).toBe(409);
  const file = await request.get("/api/media/" + id);
  expect(file.headers()["content-type"]).toBe("video/quicktime");
  expect((await file.body()).equals(data)).toBeTruthy();
  expect(
    (
      await request.delete("/api/posts/" + id + "?revision=0", { headers })
    ).ok(),
  ).toBeTruthy();
  expect((await request.get("/api/media/" + id)).status()).toBe(404);
  const bad = "/api/uploads/" + (await start(100));
  expect(
    (
      await request.put(bad + "/1", { headers, data: Buffer.alloc(100) })
    ).status(),
  ).toBe(400);
  expect((await request.delete(bad, { headers })).ok()).toBeTruthy();
});
