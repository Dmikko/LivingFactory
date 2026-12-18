import { test } from "node:test";
import assert from "node:assert/strict";
import { findDuplicateTitles } from "./find-duplicate-titles.mjs";

test("returns no duplicates for empty or unique titles", () => {
  assert.deepEqual(findDuplicateTitles([]), []);
  assert.deepEqual(findDuplicateTitles(["Zebra", "Alfa"]), []);
});

test("returns one title per group in first occurrence order without changing the input", () => {
  const titles = Object.freeze(["Zebra", "Alfa", "Alfa", "Zebra", "Alfa"]);
  assert.deepEqual(findDuplicateTitles(titles), ["Zebra", "Alfa"]);
});

test("matches titles case-insensitively and preserves the first spelling", () => {
  assert.deepEqual(findDuplicateTitles(["Rapport", "rapport"]), ["Rapport"]);
});
