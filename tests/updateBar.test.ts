import { describe, expect, test } from "vitest";
import { isUpdateWaiting } from "@/lib/updateBar";

const BUILT = 1_000_000;

describe("update bar", () => {
  test("same version: no bar", () => {
    expect(isUpdateWaiting("abc", BUILT, { version: "abc", setAt: BUILT + 5 })).toBe(false);
  });
  test("a newer build recorded after this one was made: bar", () => {
    expect(isUpdateWaiting("old", BUILT, { version: "new", setAt: BUILT + 5 })).toBe(true);
  });
  test("this build is newer than the record (release not recorded yet): no bar", () => {
    expect(isUpdateWaiting("new", BUILT, { version: "old", setAt: BUILT - 5 })).toBe(false);
  });
  test("nothing on record, or an empty version: no bar", () => {
    expect(isUpdateWaiting("abc", BUILT, null)).toBe(false);
    expect(isUpdateWaiting("abc", BUILT, undefined)).toBe(false);
    expect(isUpdateWaiting("abc", BUILT, { version: "", setAt: BUILT + 5 })).toBe(false);
  });
  test("no version baked in: no bar", () => {
    expect(isUpdateWaiting("", BUILT, { version: "new", setAt: BUILT + 5 })).toBe(false);
  });
  test("no build time baked in: falls back to the version check", () => {
    expect(isUpdateWaiting("old", NaN, { version: "new", setAt: 1 })).toBe(true);
  });
});
