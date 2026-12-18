export function findDuplicateTitles(titles) {
  const firstTitles = new Map();
  const duplicateKeys = new Set();

  for (const title of titles) {
    const key = title.toLowerCase();
    if (firstTitles.has(key)) {
      duplicateKeys.add(key);
    } else {
      firstTitles.set(key, title);
    }
  }

  const duplicates = [];
  for (const [key, title] of firstTitles) {
    if (duplicateKeys.has(key)) {
      duplicates.push(title);
    }
  }
  return duplicates;
}
