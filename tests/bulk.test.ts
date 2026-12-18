import { expect, it } from "vitest";
import { validRows } from "../src/bulk";
const rows = Array.from({ length: 51 }, (_, i) => ({
  caption: "",
  kind: "image",
  media: [{ id: crypto.randomUUID(), video: false }],
  due: 2000000040 + i * 60,
}));
it("supports 50 posts and rejects oversized and empty batches", () => {
  expect(validRows(rows.slice(0, 50))).toBe(true);
  expect(validRows(rows)).toBe(false);
  expect(validRows([])).toBe(false);
});
it("requires unique staged media and ascending whole-minute times", () => {
  const [first, next] = rows;
  expect(validRows([next, first])).toBe(false);
  expect(validRows([first, { ...next, media: first.media }])).toBe(false);
  expect(validRows([{ ...next, due: next.due + 1 }])).toBe(false);
  expect(validRows([{ ...next, kind: "story_video" }])).toBe(false);
  expect(validRows([{ ...next, kind: "story_image", caption: "feed" }])).toBe(
    false,
  );
});
