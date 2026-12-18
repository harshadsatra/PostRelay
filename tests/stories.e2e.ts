import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
test("vertical JPEG Story draft, reschedule, publish and expire", async ({
  page,
  request,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 375, height: 810 });
  await page.goto("/");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const photo = {
    name: "vertical.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(
      await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 540;
        c.height = 960;
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#2468ad";
        ctx.fillRect(0, 0, 540, 960);
        ctx.fillStyle = "#ffc245";
        ctx.beginPath();
        ctx.arc(270, 440, 160, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#18365a";
        ctx.fillRect(0, 520, 540, 440);
        return c.toDataURL("image/jpeg").split(",")[1];
      }),
      "base64",
    ),
  };
  await page.locator("textarea").fill("Feed only");
  await click("Story");
  await expect(page.locator("textarea")).toBeHidden();
  await page.locator("[type=file]").setInputFiles(photo);
  await expect(page.getByText("540 × 960")).toBeVisible();
  const frame = await page.locator(".story-frame").boundingBox();
  expect(frame!.width / frame!.height).toBeCloseTo(9 / 16);
  await page.screenshot({ path: info.outputPath("story.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await click("Save draft");
  const article = page
    .locator(".story-row")
    .filter({ has: page.locator("img[src]") });
  await expect(article).toContainText("Photo Story");
  await page.reload();
  await article.getByText("Edit").click();
  await expect(page.getByAltText("Story preview")).toBeVisible();
  await click("Schedule");
  const date = new Date(Date.now() + 19800000 + 3600000)
    .toISOString()
    .slice(0, 16);
  await page.locator("[type=datetime-local]").fill(date);
  await click("Schedule Story");
  await expect(article).toContainText("scheduled");
  const post = (await (await request.get("/api/posts")).json()).find(
    (p) => p.kind === "story_image",
  );
  expect(post.caption).toBe("");
  expect(post.scheduled_at).toBe(Date.parse(date + ":00+05:30") / 1000);
  const headers = { Origin: baseURL! };
  const invalid = await request.post("/api/posts", {
    headers,
    multipart: {
      image: photo,
      format: "story",
      caption: "bad",
      action: "draft",
      scenario: "success",
    },
  });
  expect(invalid.status()).toBe(400);
  await article.getByText("Edit").click();
  await click("Publish now");
  await click("Publish Story");
  await expect(article).toContainText("Visible until", { timeout: 12000 });
  await page.clock.setFixedTime(new Date(Date.now() + 25 * 3600000));
  await expect(article).toContainText("Story expired", { timeout: 9000 });
  expect(errors).toEqual([]);
});
test("scheduled video Story survives a closed tab and publishes once", async ({
  page,
  request,
  baseURL,
}, info) => {
  const path = info.outputPath("story.mp4");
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
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Story");
  await page.locator("[type=file]").setInputFiles(path);
  await expect(page.locator(".story-frame video")).toBeVisible();
  await expect(page.getByText(/270 × 480/)).toBeVisible();
  await click("Schedule");
  await page
    .locator("[type=datetime-local]")
    .fill(new Date(Date.now() + 19800000 + 3600000).toISOString().slice(0, 16));
  await click("Schedule Story");
  await expect(
    page.locator(".story-row").filter({ hasText: "Video Story" }),
  ).toContainText("scheduled");
  const get = async () =>
    (await (await request.get("/api/posts")).json()).find(
      (p) => p.kind === "story_video",
    );
  const post = await get();
  const headers = { Origin: baseURL! };
  expect(
    (await request.get("/api/uploads/" + post.id + "/status")).status(),
  ).toBe(404);
  const r = await request.patch("/api/posts/" + post.id, {
    headers,
    multipart: {
      format: "story",
      revision: "0",
      scenario: "success",
      action: "schedule",
      due: String(Math.floor(Date.now() / 1000) + 3),
    },
  });
  expect(r.ok()).toBeTruthy();
  await page.close();
  await new Promise((resolve) => setTimeout(resolve, 3200));
  const tick = () => request.get("/cdn-cgi/handler/scheduled");
  await Promise.all([tick(), tick()]);
  await expect
    .poll(async () => (await get()).status, { timeout: 16000 })
    .toBe("published");
  expect(await get()).toMatchObject({
    attempts: 1,
    ig_media_id: "mock-media-" + post.id,
  });
});
