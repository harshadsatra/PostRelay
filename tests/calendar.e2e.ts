import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
test.use({ timezoneId: "America/Los_Angeles" });
test("calendar moves all formats, preserves IST and rejects stale edits", async ({
  page,
  request,
  baseURL,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    if (!errors.length) console.log(e.message);
    errors.push(e.message);
  });
  await page.goto("/");
  const headers = { Origin: baseURL! };
  const buffer = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 400;
      return c.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const image = { name: "a.jpg", mimeType: "image/jpeg", buffer };
  const photo = async () => ({
    id: (
      await (
        await request.post("/api/photos", { headers, data: buffer })
      ).json()
    ).id,
    video: false,
  });
  const path = info.outputPath("clip.mp4");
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
  const data = readFileSync(path);
  const video = async () => {
    const id = (
      await (
        await request.post("/api/uploads", {
          headers,
          data: { bytes: data.length, mime: "video/mp4" },
        })
      ).json()
    ).id;
    expect(
      (await request.put("/api/uploads/" + id + "/1", { headers, data })).ok(),
    ).toBeTruthy();
    expect(
      (
        await request.post("/api/uploads/" + id + "/complete", { headers })
      ).ok(),
    ).toBeTruthy();
    return id;
  };
  const now = new Date(Date.now() + 19800000);
  const month = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  )
    .toISOString()
    .slice(0, 7);
  const at = (day: number, time = "00:05") =>
    Date.parse(month + "-" + day + "T" + time + ":00+05:30") / 1000;
  const media = [
    { image, caption: "Morning light" },
    { upload: await video(), caption: "Reel test" },
    {
      slides: JSON.stringify([
        await photo(),
        { id: await video(), video: true },
      ]),
      caption: "Mixed",
    },
    { image, format: "story" },
    { upload: await video(), format: "story" },
    { image, caption: "Unscheduled" },
  ];
  const ids: string[] = [];
  for (const [i, m] of media.entries()) {
    const r = await request.post("/api/posts", {
      headers,
      multipart: {
        scenario: "reject",
        action: i === 5 ? "draft" : "schedule",
        due: String(at(10 + i)),
        ...m,
      },
    });
    expect(r.ok()).toBeTruthy();
    ids.push((await r.json()).id);
  }
  const rows = async () =>
    (await (await request.get("/api/posts")).json()).filter((p) =>
      ids.includes(p.id),
    );
  const initial = await rows();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.reload();
  await click("Calendar");
  await click("Next month");
  const cell = (d: number) =>
    page.locator('[data-date="' + month + "-" + d + '"]');
  for (let i = 0; i < 5; i++) {
    const item = page.locator('[data-post="' + ids[i] + '"]');
    await expect(item).toBeVisible();
    await item.dragTo(cell(18 + i));
    await expect(cell(18 + i).locator(".entry")).toContainText("00:05");
  }
  for (const p of await rows()) {
    const i = ids.indexOf(p.id);
    if (i === 5) continue;
    expect(p).toMatchObject({
      ...initial.find((row) => row.id === p.id),
      revision: 1,
      scheduled_at: at(18 + i),
    });
  }
  await page.screenshot({
    path: info.outputPath("calendar.png"),
    fullPage: true,
  });
  await click("Undo");
  await expect(cell(14).locator(".entry")).toContainText("Video Story");
  const patch = (due: number) =>
    request.patch("/api/posts/" + ids[0] + "/schedule", {
      headers,
      data: { revision: 0, due },
    });
  expect((await patch(at(24))).status()).toBe(409);
  expect((await patch(1)).status()).toBe(400);
  await page
    .locator(".draft-item")
    .filter({ hasText: "Unscheduled" })
    .dragTo(cell(26));
  const input = page.locator("dialog input");
  await expect(input).toHaveValue(month + "-26T10:00");
  await click("Save time");
  await expect(cell(26)).toContainText("Unscheduled");
  await page.setViewportSize({ width: 375, height: 810 });
  await cell(18).click();
  await page
    .locator(".agenda button")
    .filter({ hasText: "Reschedule" })
    .click();
  await input.fill(month + "-27T17:45");
  await click("Save time");
  await expect(page.locator(".agenda time")).toHaveText("17:45");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await page.screenshot({
    path: info.outputPath("mobile.png"),
    fullPage: true,
  });
  expect((await rows()).find((p) => p.id === ids[0]).scheduled_at).toBe(
    at(27, "17:45"),
  );
  expect(errors).toEqual([]);
});
