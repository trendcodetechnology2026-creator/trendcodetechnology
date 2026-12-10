import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { parseAdminListQuery, paginateArray, buildListPagePipeline } from "./admin-pagination.js";
import { readListSnapshot, invalidateListSnapshot } from "./list-snapshot.js";

const fixture = Array.from({ length: 10000 }, (_, index) => ({
  id: String(index), createdAt: new Date(1700000000000 + Math.floor(index / 3)).toISOString(),
  name: `Candidate ${index}`, email: `person${index}@example.test`, resumeData: "binary-secret",
}));

test("10,000 records are reachable in bounded pages with no duplicates or resume payload", () => {
  const ids = [];
  let cursor;
  do {
    const options = parseAdminListQuery({ limit: "100", cursor });
    const page = paginateArray(fixture, "applications", options);
    assert.equal(page.total, fixture.length);
    assert.ok(page.items.length <= 100);
    assert.ok(page.items.every((row) => !("resumeData" in row)));
    ids.push(...page.items.map((row) => row.id));
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(ids.length, fixture.length);
  assert.equal(new Set(ids).size, fixture.length);
});

test("cursor remains stable when a newer record is appended between requests", () => {
  const options = parseAdminListQuery({ limit: "20" });
  const first = paginateArray(fixture, "applications", options);
  const changed = [...fixture, { id: "new", createdAt: new Date().toISOString(), name: "New" }];
  const second = paginateArray(changed, "applications", parseAdminListQuery({ limit: "20", cursor: first.nextCursor }));
  const originalSecond = paginateArray(fixture, "applications", parseAdminListQuery({ limit: "20", cursor: first.nextCursor }));
  assert.deepEqual(second.items, originalSecond.items);
});

test("literal search finds old rows outside the first page and binds cursor to filters", () => {
  const matches = paginateArray(fixture, "applications", parseAdminListQuery({ limit: "50", q: "PERSON0@" }));
  assert.equal(matches.total, 1);
  assert.equal(matches.items[0].id, "0");
  assert.equal(paginateArray(fixture, "applications", parseAdminListQuery({ q: ".*" })).total, 0);
  const page = paginateArray(fixture, "applications", parseAdminListQuery({ limit: "5", q: "candidate" }));
  assert.throws(() => parseAdminListQuery({ cursor: page.nextCursor, q: "different" }), { status: 400 });
});

test("limits and malformed cursors are validated; legacy queries remain unpaged", () => {
  assert.equal(parseAdminListQuery({}).paged, false);
  assert.equal(parseAdminListQuery({ limit: "999999" }).limit, 100);
  for (const limit of ["-1", "0", "2.5", "NaN", "Infinity"]) {
    assert.throws(() => parseAdminListQuery({ limit }), { status: 400 });
  }
  assert.throws(() => parseAdminListQuery({ cursor: "bad" }), { status: 400 });
});

test("offer and gallery filters apply before totals and pagination", () => {
  const offers = [
    { id: "1", candidateName: "Old intern" },
    { id: "2", offerType: "intern", candidateName: "New intern" },
    { id: "3", offerType: "work", candidateName: "Employee" },
  ];
  const page = paginateArray(offers, "offers", parseAdminListQuery({ limit: "1", type: "intern" }));
  assert.equal(page.total, 2);
  assert.equal(page.hasMore, true);
  const gallery = paginateArray([{ title: "Day", category: "Office" }], "gallery", parseAdminListQuery({ category: "office" }));
  assert.equal(gallery.total, 1);
});

test("Mongo query projects binary data early, caps results, and escapes regex operators", () => {
  const pipeline = buildListPagePipeline("applications", parseAdminListQuery({ limit: "50", q: "a+b.*" }));
  assert.deepEqual(pipeline[1], { $project: { "items.resumeData": 0 } });
  const predicate = pipeline.find((stage) => stage.$match?.$expr).$match.$expr.$and[0];
  assert.equal(predicate.$or[0].$regexMatch.regex, "a\\+b\\.\\*");
  const facet = pipeline.at(-1).$facet;
  assert.ok(facet.rows.some((stage) => stage.$limit === 51));
  assert.deepEqual(facet.count, [{ $count: "value" }]);
});

test("local snapshots are reused, invalidated on writes, and detect external file changes", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tct-snapshot-test-"));
  const file = path.join(directory, "items.json");
  try {
    await writeFile(file, JSON.stringify([{ id: "a" }]));
    const first = await readListSnapshot(file);
    assert.equal(await readListSnapshot(file), first);
    invalidateListSnapshot(file);
    assert.notEqual(await readListSnapshot(file), first);
    await writeFile(file, JSON.stringify([{ id: "a" }, { id: "new" }]));
    assert.equal((await readListSnapshot(file)).length, 2);
  } finally {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep + "tct-snapshot-test-"));
    await rm(directory, { recursive: true, force: true });
  }
});
