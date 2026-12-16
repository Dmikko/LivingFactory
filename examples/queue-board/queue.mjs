export const QUEUE_CAPACITY = 5;

export function queueText(count) {
  if (!Number.isSafeInteger(count) || count < 0)
    throw new RangeError("Expected a nonnegative queue count.");
  if (count === 0) return "Queue empty";
  return count === 1 ? "1 task waiting" : count + " tasks waiting";
}

export function createQueue() {
  const tasks = [];
  return {
    get tasks() {
      return [...tasks];
    },
    get entries() {
      return tasks.map((title, index) => ({
        title,
        position: index + 1,
        status: index === 0 ? "Next" : "Waiting",
        estimatedWaitMinutes: index * 5,
      }));
    },
    add(title) {
      const trimmed = title.trim();
      if (!trimmed || tasks.length >= QUEUE_CAPACITY) return false;
      tasks.push(trimmed);
      return true;
    },
    finishNext() {
      return tasks.shift();
    },
    clear() {
      tasks.length = 0;
    },
  };
}
