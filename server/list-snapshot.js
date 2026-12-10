import { stat, readFile } from "node:fs/promises";

// Pagination/search should not parse the same growing JSON file on every click.
// Stat on every read so edits made outside this process are also visible.
const snapshots = new Map();
export function invalidateListSnapshot(file) {
  snapshots.delete(file);
}

export async function readListSnapshot(file) {
  let info;
  try {
    info = await stat(file);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const stamp = `${info.mtimeMs}:${info.ctimeMs}:${info.size}:${info.ino}`;
  let cached = snapshots.get(file);
  if (!cached || cached.stamp !== stamp) {
    cached = { stamp, promise: readFile(file, "utf8").then((raw) => {
      const rows = JSON.parse(raw);
      return Array.isArray(rows) ? rows : [];
    }) };
    snapshots.set(file, cached);
    cached.promise.catch(() => {
      if (snapshots.get(file) === cached) snapshots.delete(file);
    });
  }
  return cached.promise;
}
