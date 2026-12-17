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

test("derives positions, statuses, and estimated waits from the current queue", () => {
  const queue = createQueue();
  queue.add("Review");
  assert.deepEqual(queue.entries, [
    { title: "Review", position: 1, status: "Next", estimatedWaitMinutes: 0 },
  ]);

  queue.add("Build");
  queue.add("Review");
  assert.deepEqual(queue.entries, [
    { title: "Review", position: 1, status: "Next", estimatedWaitMinutes: 0 },
    { title: "Build", position: 2, status: "Waiting", estimatedWaitMinutes: 5 },
    { title: "Review", position: 3, status: "Waiting", estimatedWaitMinutes: 10 },
  ]);

  queue.finishNext();
  assert.deepEqual(queue.entries, [
    { title: "Build", position: 1, status: "Next", estimatedWaitMinutes: 0 },
    { title: "Review", position: 2, status: "Waiting", estimatedWaitMinutes: 5 },
  ]);
});

test("rejects a sixth task without changing the queue and accepts it after finishing", () => {
  const queue = createQueue();
  const titles = ["Review", "Build", "Review", "Test", "Ship"];
  for (const title of titles) {
    assert.equal(queue.add(title), true);
  }
  assert.deepEqual(queue.tasks, titles);

  const fullEntries = queue.entries;
  assert.equal(queue.add("Pack"), false);
  assert.deepEqual(queue.tasks, titles);
  assert.deepEqual(queue.entries, fullEntries);

  assert.equal(queue.finishNext(), "Review");
  assert.equal(queue.add("Pack"), true);
  assert.deepEqual(queue.tasks, ["Build", "Review", "Test", "Ship", "Pack"]);
  assert.deepEqual(queue.entries[0], {
    title: "Build",
    position: 1,
    status: "Next",
    estimatedWaitMinutes: 0,
  });
  assert.equal(queue.entries.at(-1).estimatedWaitMinutes, 20);
});

test("finishing an empty queue leaves it empty", () => {
  const queue = createQueue();

  assert.equal(queue.finishNext(), undefined);
  assert.deepEqual(queue.tasks, []);
  assert.deepEqual(queue.entries, []);
});

test("undo restores only the latest finished task to the front", () => {
  const queue = createQueue();
  assert.equal(queue.canUndo, false);
  assert.equal(queue.undoLast(), false);
  for (const title of ["Review", "Build", "Ship"]) queue.add(title);

  queue.finishNext();
  queue.finishNext();
  assert.equal(queue.canUndo, true);
  assert.equal(queue.undoLast(), true);
  assert.equal(queue.canUndo, false);
  assert.equal(queue.undoLast(), false);
  assert.deepEqual(queue.entries, [
    { title: "Build", position: 1, status: "Next", estimatedWaitMinutes: 0 },
    { title: "Ship", position: 2, status: "Waiting", estimatedWaitMinutes: 5 },
  ]);
});

test("undo respects capacity and clear discards the saved task", () => {
  const queue = createQueue();
  queue.add("Review");
  queue.finishNext();
  assert.equal(queue.finishNext(), undefined);
  assert.equal(queue.canUndo, true);
  assert.equal(queue.undoLast(), true);

  queue.finishNext();
  const titles = ["Build", "Test", "Pack", "Ship", "Document"];
  for (const title of titles) queue.add(title);
  assert.equal(queue.canUndo, false);
  assert.equal(queue.undoLast(), false);
  assert.deepEqual(queue.tasks, titles);

  queue.finishNext();
  assert.equal(queue.canUndo, true);
  queue.clear();
  assert.equal(queue.canUndo, false);
  assert.equal(queue.undoLast(), false);
  assert.deepEqual(queue.tasks, []);
});

test("removes one waiting duplicate by position and preserves FIFO and Undo", () => {
  const queue = createQueue();
  for (const title of ["Finished", "Review", "Build", "Review", "Test"]) queue.add(title);
  assert.equal(queue.finishNext(), "Finished");
  assert.equal(queue.add("Review"), true);
  assert.equal(queue.canUndo, false);

  for (const position of [0, 1, 2.5, 6, NaN]) {
    assert.equal(queue.removeWaiting(position), false);
  }
  assert.deepEqual(queue.tasks, ["Review", "Build", "Review", "Test", "Review"]);
  assert.equal(queue.removeWaiting(5), true);
  assert.deepEqual(queue.entries, [
    { title: "Review", position: 1, status: "Next", estimatedWaitMinutes: 0 },
    { title: "Build", position: 2, status: "Waiting", estimatedWaitMinutes: 5 },
    { title: "Review", position: 3, status: "Waiting", estimatedWaitMinutes: 10 },
    { title: "Test", position: 4, status: "Waiting", estimatedWaitMinutes: 15 },
  ]);
  assert.equal(queue.canUndo, true);
  assert.equal(queue.undoLast(), true);
  assert.equal(queue.canUndo, false);
  assert.equal(queue.add("Ship"), false);
  assert.deepEqual(queue.tasks, ["Finished", "Review", "Build", "Review", "Test"]);
});

test("clears every task and restores all capacity for a new FIFO queue", () => {
  const queue = createQueue();
  for (const title of ["Review", "Build", "Review", "Test", "Ship"]) {
    assert.equal(queue.add(title), true);
  }
  assert.equal(queue.add("Pack"), false);

  queue.clear();
  queue.clear();
  assert.deepEqual(queue.tasks, []);
  assert.deepEqual(queue.entries, []);
  assert.equal(queue.finishNext(), undefined);

  for (const title of ["Pack", "Test", "Pack", "Build", "Ship"]) {
    assert.equal(queue.add(title), true);
  }
  assert.deepEqual(queue.entries[0], {
    title: "Pack",
    position: 1,
    status: "Next",
    estimatedWaitMinutes: 0,
  });
  assert.equal(queue.finishNext(), "Pack");
  assert.deepEqual(queue.tasks, ["Test", "Pack", "Build", "Ship"]);
});
