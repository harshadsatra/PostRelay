import { test, expect } from "@playwright/test";
test("JPEG draft, edit, rejection, retry and lost response", async ({
  page,
}) => {
  page.on("pageerror", (e) => console.error(e.message));
  await page.route("**/api/posts", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const r = await route.fetch();
    await route.fulfill({
      response: r,
      json: (await r.json()).filter((p) => p.kind === "image"),
    });
  });
  await page.goto("/");
  const photo = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 400;
      return c.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const add = async () =>
    page.locator("[type=file]").setInputFiles({
      name: "demo.jpg",
      mimeType: "image/jpeg",
      buffer: photo,
    });
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await add();
  await page.locator("textarea").fill("Test draft");
  await click("Save draft");
  await expect(page.locator("article")).toContainText("Test draft");
  await page.reload();
  await click("Edit");
  await page.getByLabel("Mock response").selectOption("reject");
  await click("Publish post");
  await expect(page.locator("article")).toContainText("rejected", {
    timeout: 12000,
  });
  await click("Retry");
  await expect(page.locator(".published")).toHaveCount(1, { timeout: 12000 });
  await add();
  await page.getByLabel("Mock response").selectOption("timeout");
  await click("Publish post");
  await expect(page.locator(".needs_review")).toHaveCount(1, {
    timeout: 12000,
  });
  await page.screenshot({ path: "test-results/dashboard.png", fullPage: true });
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
});
test("due post survives a closed tab and overlapping scheduler ticks", async ({
  page,
  request,
  baseURL,
}) => {
  await page.goto("/");
  const buffer = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 400;
      return c.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const due = Math.floor(Date.now() / 1000) + 3;
  const response = await request.post("/api/posts", {
    headers: { Origin: baseURL! },
    multipart: {
      image: { name: "scheduled.jpg", mimeType: "image/jpeg", buffer },
      caption: "Timer",
      action: "schedule",
      due: String(due),
      scenario: "success",
    },
  });
  expect(response.ok()).toBeTruthy();
  const { id } = await response.json();
  await page.close();
  const post = async () =>
    (await (await request.get("/api/posts")).json()).find(
      (p: any) => p.id === id,
    );
  const tick = () => request.get("/cdn-cgi/handler/scheduled");
  await tick();
  expect((await post()).status).toBe("scheduled");
  await new Promise((resolve) => setTimeout(resolve, 3200));
  await Promise.all([tick(), tick()]);
  await expect
    .poll(async () => (await post()).status, { timeout: 10000 })
    .toBe("published");
  expect((await post()).attempts).toBe(1);
});
