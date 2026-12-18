import { expect, it } from "vitest";
import { parseSlides } from "../src/carousel";
const items = Array.from({ length: 11 }, (_, i) => ({
  id: crypto.randomUUID(),
  video: i % 2 === 0,
}));
it("preserves mixed media order at the 10 item boundary", () => {
  const ten = items.slice(0, 10);
  expect(parseSlides(JSON.stringify(ten))).toEqual(ten);
});
it("rejects invalid slide counts, duplicates and malformed items", () => {
  for (const value of [
    [],
    items,
    [items[0]],
    [items[0], items[0]],
    [null, items[1]],
    [items[0], { ...items[1], video: "true" }],
  ])
    expect(parseSlides(JSON.stringify(value))).toBeNull();
});
