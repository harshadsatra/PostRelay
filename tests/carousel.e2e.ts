import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
test("mixed slides drag, swipe, edit and schedule as a single post", async ({
  page,
  request,
  baseURL,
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
    path,
  ]);
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.message);
  });
  page.on("response", async (r) => {
    if (r.status() >= 400)
      console.log(r.url(), r.status(), (await r.text()).slice(0, 300));
  });
  await page.goto("/");
  const photo = async (color: string) => ({
    name: color + ".jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(
      await page.evaluate((color) => {
        const c = document.createElement("canvas");
        c.width = c.height = 400;
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 400, 400);
        return c.toDataURL("image/jpeg").split(",")[1];
      }, color),
      "base64",
    ),
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Carousel");
  await page
    .locator("[type=file]")
    .setInputFiles([
      await photo("coral"),
      { name: "test.mp4", mimeType: "video/mp4", buffer: readFileSync(path) },
      await photo("teal"),
    ]);
  const strip = page.locator(".strip button");
  await expect(strip).toHaveCount(3);
  await strip.nth(1).dragTo(strip.first());
  await expect(page.locator(".stage video")).toBeVisible();
  await page.locator(".stage").evaluate((el) => {
    for (const [type, x] of [
      ["touchstart", 240],
      ["touchend", 30],
    ] as const) {
      const t = new Touch({
        identifier: 1,
        target: el,
        clientX: x,
        clientY: 50,
      });
      el.dispatchEvent(
        new TouchEvent(type, {
          touches: type === "touchstart" ? [t] : [],
          changedTouches: [t],
        }),
      );
    }
  });
  await expect(page.locator(".stage img")).toHaveAttribute("alt", "Slide 2");
  await page.locator("textarea").fill("Mixed collection");
  await page.setViewportSize({ width: 375, height: 800 });
  await page.screenshot({
    path: info.outputPath("mobile.png"),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await click("Save draft");
  const article = page
    .locator("article")
    .filter({ hasText: "Mixed collection" });
  await expect(article).toContainText("Carousel · 3 · draft");
  const get = async () =>
    (await (await request.get("/api/posts")).json()).find(
      (p) => p.caption === "Mixed collection",
    );
  const draft = await get();
  expect(draft.slides.map((s) => s.video)).toEqual([true, false, false]);
  await page.reload();
  await article.getByText("Edit").click();
  await click("Later →");
  await click("Schedule");
  const date = new Date(Date.now() + 19800000 + 3600000)
    .toISOString()
    .slice(0, 16);
  await page.locator("[type=datetime-local]").fill(date);
  await click("Schedule post");
  await expect(article).toContainText("scheduled");
  const scheduled = await get();
  expect(scheduled.slides).toEqual([
    draft.slides[1],
    draft.slides[0],
    draft.slides[2],
  ]);
  expect(scheduled.scheduled_at).toBe(Date.parse(date + ":00+05:30") / 1000);
  const headers = { Origin: baseURL! };
  const due = Math.floor(Date.now() / 1000) + 3;
  const r = await request.patch("/api/posts/" + draft.id, {
    headers,
    multipart: {
      caption: draft.caption,
      revision: "1",
      action: "schedule",
      scenario: "success",
      due: String(due),
      slides: JSON.stringify(scheduled.slides),
    },
  });
  expect(r.ok()).toBeTruthy();
  await page.close();
  await new Promise((resolve) => setTimeout(resolve, 3200));
  await request.get("/cdn-cgi/handler/scheduled");
  await expect
    .poll(async () => (await get()).status, { timeout: 16000 })
    .toBe("published");
  expect((await get()).attempts).toBe(1);
  expect(errors).toEqual([]);
});
test("a rejected slide blocks the parent, retry succeeds, stale edits cannot reuse media", async ({
  request,
  baseURL,
  page,
}) => {
  await page.goto("/");
  const headers = { Origin: baseURL! };
  const data = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 200;
      return c.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const stage = async () => ({
    id: (await (await request.post("/api/photos", { headers, data })).json())
      .id,
    video: false,
  });
  const a = await stage(),
    b = await stage(),
    c = await stage();
  const multipart = {
    caption: "Retry",
    scenario: "reject",
    action: "draft",
    slides: JSON.stringify([a, b]),
  };
  const response = await request.post("/api/posts", { headers, multipart });
  expect(response.ok()).toBeTruthy();
  const { id } = await response.json();
  expect(
    (await request.post("/api/posts", { headers, multipart })).status(),
  ).toBe(409);
  const url = "/api/posts/" + id;
  const edit = {
    ...multipart,
    slides: JSON.stringify([c, b]),
    revision: "0",
    action: "now",
  };
  expect(
    (await request.patch(url, { headers, multipart: edit })).ok(),
  ).toBeTruthy();
  expect(
    (await request.patch(url, { headers, multipart: edit })).status(),
  ).toBe(409);
  await expect
    .poll(async () => (await request.get("/api/media/" + a.id)).status())
    .toBe(404);
  const get = async () =>
    (await (await request.get("/api/posts")).json()).find((p) => p.id === id);
  await expect
    .poll(async () => (await get()).status, { timeout: 16000 })
    .toBe("failed");
  expect(await get()).toMatchObject({
    container_id: null,
    ig_media_id: null,
    error: expect.stringContaining("slide 1"),
  });
  expect((await request.post(url + "/retry", { headers })).ok()).toBeTruthy();
  await expect
    .poll(async () => (await get()).status, { timeout: 16000 })
    .toBe("published");
  expect((await get()).attempts).toBe(2);
});
