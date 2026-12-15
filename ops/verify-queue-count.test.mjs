import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { queueText } = await import(pathToFileURL(resolve("examples/queue-board/queue.mjs")));

test("keeps the existing queue captions and caps counts at 100", () => {
  assert.equal(queueText(0), "Queue empty");
  assert.equal(queueText(1), "1 task waiting");
  for (let count = 2; count < 100; count++) assert.equal(queueText(count), count + " tasks waiting");
  for (const count of [100, 101, 1000, Number.MAX_SAFE_INTEGER])
    assert.equal(queueText(count), "99+ tasks waiting");
});

test("preserves RangeError for invalid counts", () => {
  for (const count of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "100"])
    assert.throws(() => queueText(count), RangeError);
});
