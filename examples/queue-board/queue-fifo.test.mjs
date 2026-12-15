import assert from "node:assert/strict";
import { test } from "node:test";
import { createQueue } from "./queue.mjs";

test("adds trimmed titles and rejects empty or whitespace-only titles", () => {
  const queue = createQueue();

  assert.equal(queue.add("  Review changes  "), true);
  assert.equal(queue.add(""), false);
  assert.equal(queue.add(" \t\n "), false);
  assert.deepEqual(queue.tasks, ["Review changes"]);
});

test("finishes tasks in insertion order and keeps duplicate titles as separate entries", () => {
  const queue = createQueue();
  queue.add("Review");
  queue.add("Build");
  queue.add("Review");

  assert.deepEqual(queue.tasks, ["Review", "Build", "Review"]);
  assert.equal(queue.finishNext(), "Review");
  assert.deepEqual(queue.tasks, ["Build", "Review"]);
  assert.equal(queue.finishNext(), "Build");
  assert.equal(queue.finishNext(), "Review");
  assert.deepEqual(queue.tasks, []);
});

test("derives positions and statuses from the current queue", () => {
  const queue = createQueue();
  queue.add("Review");
  assert.deepEqual(queue.entries, [
    { title: "Review", position: 1, status: "Next" },
  ]);

  queue.add("Build");
  queue.add("Review");
  assert.deepEqual(queue.entries, [
    { title: "Review", position: 1, status: "Next" },
    { title: "Build", position: 2, status: "Waiting" },
    { title: "Review", position: 3, status: "Waiting" },
  ]);

  queue.finishNext();
  assert.deepEqual(queue.entries, [
    { title: "Build", position: 1, status: "Next" },
    { title: "Review", position: 2, status: "Waiting" },
  ]);
});

test("finishing an empty queue leaves it empty", () => {
  const queue = createQueue();

  assert.equal(queue.finishNext(), undefined);
  assert.deepEqual(queue.tasks, []);
  assert.deepEqual(queue.entries, []);
});
