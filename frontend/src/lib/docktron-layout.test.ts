import { expect, it } from "vitest";
import { WIDE_MIN_WIDTH, layoutMode } from "./docktron-layout";

it("phone below 600, BIG LAYER at and above 600 (live on rotation/fold)", () => {
  expect(WIDE_MIN_WIDTH).toBe(600);
  expect(layoutMode(320)).toBe("phone");
  expect(layoutMode(599)).toBe("phone");
  expect(layoutMode(600)).toBe("wide");
  expect(layoutMode(1280)).toBe("wide");
});
