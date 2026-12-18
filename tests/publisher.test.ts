import { expect, it } from "vitest";
import { mockPublish } from "../src/publisher";
import worker from "../src/index";
it("recovers from a confirmed rejection", () => {
  expect(mockPublish("1", "reject", 1).status).toBe("failed");
  expect(mockPublish("1", "reject", 2).media).toBe("mock-media-1");
});
it("holds uncertain publishes for review", () => {
  expect(mockPublish("1", "timeout", 1).status).toBe("needs_review");
});
it("refuses public hosts or disabled mocks", async () => {
  for (const [host, flag] of [
    ["example.org", "1"],
    ["localhost", "0"],
  ]) {
    const r = await worker.fetch(new Request("https://" + host + "/api/me"), {
      LOCAL_MOCK: flag,
    });
    expect(r.status).toBe(403);
  }
});
