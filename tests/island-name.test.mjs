import assert from "node:assert/strict";
import test from "node:test";
import { formatIslandName } from "../lib/format-island-name.mjs";

test("converts hyphen-separated island names to title case", () => {
  assert.equal(formatIslandName("north-CORAL-island"), "North Coral Island");
});

test("returns an empty string for whitespace", () => {
  assert.equal(formatIslandName(" \t\n "), "");
});
