import { test } from "node:test";
import assert from "node:assert/strict";
import { queueText } from "./queue.mjs";
test("queue count is readable for zero, one and multiple tasks", () => {
  assert.deepEqual([0, 1, 2].map(queueText), [
    "Queue empty",
    "1 task waiting",
    "2 tasks waiting",
  ]);
  assert.throws(() => queueText(-1), RangeError);
});
