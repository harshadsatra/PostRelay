import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
test.use({ timezoneId: "America/New_York" });
test("mixed batch skips existing slots and excluded weekdays and survives replay", async ({
  page,
  request,
  baseURL,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    if (!errors.length) console.log(e.message);
    errors.push(e.message);
  });
  page.on("response", async (r) => {
    if (r.status() >= 400)
      console.log(r.url(), r.status(), (await r.text()).slice(0, 300));
  });
  await page.goto("/");
  const headers = { Origin: baseURL! };
  const jpeg = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 300;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#4067ad";
      ctx.fillRect(0, 0, 300, 300);
      return c.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const photo = { name: "photo.jpg", mimeType: "image/jpeg", buffer: jpeg };
  const path = info.outputPath("bulk.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=270x480:rate=24",
    "-t",
    "3",
    "-c:v",
    "libx264",
    path,
  ]);
  const video = {
    name: "test.mp4",
    mimeType: "video/mp4",
    buffer: readFileSync(path),
  };
  const first = new Date(Date.now() + 110 * 86400000);
  first.setUTCDate(first.getUTCDate() + ((8 - first.getUTCDay()) % 7));
  const start = first.toISOString().slice(0, 10);
  const due = Date.parse(start + "T09:00:00+05:30") / 1000;
  expect(
    (
      await request.post("/api/posts", {
        headers,
        multipart: {
          image: photo,
          caption: "Occupied",
          scenario: "success",
          action: "schedule",
          due: String(due + 25),
        },
      })
    ).ok(),
  ).toBeTruthy();
  await page.reload();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Bulk");
  await page.getByLabel("Start date").fill(start);
  await click("Tue");
  await page
    .getByLabel("Add batch files")
    .setInputFiles([photo, video, photo, video, photo, video]);
  await page.getByLabel("Select post 3").check();
  await page.getByLabel("Select post 4").check();
  await click("Group as carousel");
  await expect(page.locator(".batch-row")).toHaveCount(5);
  await page.getByLabel("Format 4").selectOption("story");
  await page.getByLabel("Format 5").selectOption("story");
  await page.getByLabel("Caption 3").fill("Album");
  await expect(page.locator(".batch-row time").first()).toContainText(
    /1:00 pm/i,
  );
  await page.screenshot({ path: info.outputPath("bulk.png"), fullPage: true });
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await page.locator(".batch-row").nth(2).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("mobile.png") });
  const payload = page.waitForRequest("**/api/bulk");
  await click("Schedule all");
  await expect(page.locator(".bulk .cal-message")).toContainText(
    "5 scheduled",
    { timeout: 12000 },
  );
  const data = (await payload).postDataJSON();
  expect(
    (await request.post("/api/bulk", { headers, data })).ok(),
  ).toBeTruthy();
  const posts = (await (await request.get("/api/posts")).json())
    .filter((p) => p.batch_id === data.id)
    .sort((a, b) => a.scheduled_at - b.scheduled_at);
  expect(posts.map((p) => p.kind)).toEqual([
    "image",
    "reel",
    "carousel",
    "story_image",
    "story_video",
  ]);
  expect(posts.map((p) => (p.scheduled_at - due) / 3600)).toEqual([
    4, 9, 48, 52, 57,
  ]);
  expect(posts[2].caption).toBe("Album");
  expect(posts[2].slides.map((s) => s.video)).toEqual([false, true]);
  await click("View calendar");
  await expect(page.locator(".agenda")).toContainText("Occupied");
  expect(errors).toEqual([]);
});
test("a conflict rolls back every post and preserves all staged uploads", async ({
  request,
  page,
  baseURL,
}) => {
  const headers = { Origin: baseURL! };
  await page.goto("/");
  const data = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 240;
      return c.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const stage = async () =>
    (await (await request.post("/api/photos", { headers, data })).json()).id;
  const due = Math.ceil(Date.now() / 60000) * 60 + 300 * 86400;
  const row = (id: string, t: number) => ({
    kind: "image",
    caption: "",
    due: t,
    media: [{ id, video: false }],
  });
  const send = (id: string, rows: unknown[]) =>
    request.post("/api/bulk", {
      headers,
      data: { id, rows, scenario: "success" },
    });
  const id = randomUUID(),
    a = await stage(),
    b = await stage();
  expect(
    (await send(randomUUID(), [row(await stage(), due + 60)])).status(),
  ).toBe(200);
  expect((await send(id, [row(a, due), row(b, due + 60)])).status()).toBe(409);
  const posts = async () =>
    (await (await request.get("/api/posts")).json()).filter(
      (p) => p.batch_id === id,
    );
  expect(await posts()).toHaveLength(0);
  expect((await send(id, [row(a, due), row(b, due + 120)])).status()).toBe(200);
  expect(await posts()).toHaveLength(2);
});
test("custom times, order and retry after a lost response", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const buffer = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 240;
      return c.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const file = { name: "day.jpg", mimeType: "image/jpeg", buffer };
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Bulk");
  const day = new Date(Date.now() + 450 * 86400000).toISOString().slice(0, 10);
  await page.getByLabel("Start date").fill(day);
  await page.getByLabel("Slot 1", { exact: true }).fill("19:30");
  await page.getByLabel("Slot 2", { exact: true }).fill("19:30");
  await page.getByLabel("Slot 3", { exact: true }).fill("00:01");
  await page.getByLabel("Add batch files").setInputFiles([file, file]);
  await page.getByLabel("Caption 1").fill("Later in order");
  await page.getByLabel("Caption 2").fill("Earlier in order");
  await page.getByRole("button", { name: "Move later" }).first().click();
  await expect(page.getByLabel("Caption 1")).toHaveValue("Earlier in order");
  let batch = "";
  await page.route(
    "**/api/bulk",
    async (route) => {
      batch = route.request().postDataJSON().id;
      const result = await route.fetch();
      expect(result.ok()).toBeTruthy();
      await route.abort();
    },
    { times: 1 },
  );
  await click("Schedule all");
  await expect(page.getByText(/Confirmation pending/)).toBeVisible();
  await click("Dismiss");
  await click("Confirm batch");
  await expect(page.locator(".bulk .cal-message")).toContainText("2 scheduled");
  const posts = (await (await request.get("/api/posts")).json())
    .filter((p) => p.batch_id === batch)
    .sort((a, b) => a.scheduled_at - b.scheduled_at);
  expect(posts.map((p) => p.caption)).toEqual([
    "Earlier in order",
    "Later in order",
  ]);
  expect(posts.map((p) => p.scheduled_at)).toEqual(
    ["00:01", "19:30"].map(
      (t) => Date.parse(day + "T" + t + ":00+05:30") / 1000,
    ),
  );
});
