export function queueText(count) {
  if (!Number.isSafeInteger(count) || count < 0)
    throw new RangeError("Expected a nonnegative queue count.");
  if (count === 0) return "Queue empty";
  return count === 1 ? "1 task waiting" : count + " tasks waiting";
}
