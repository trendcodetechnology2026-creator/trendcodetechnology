import test from "node:test";
import assert from "node:assert/strict";
import { buildAttendanceIndex } from "../src/components/adminAttendanceData.js";

test("attendance indexes preserve records, ordering, legacy months and member isolation", () => {
  const records = [
    { id: "a", memberId: "one", date: "2026-12-10", status: "present" },
    { id: "b", memberId: "two", date: "2026-12-10", month: "2026-12", status: "late" },
    { id: "c", memberId: "one", date: "2026-11-30", month: "2026-11", status: "leave" },
    { id: "d", memberId: "one", date: "2026-12-11", month: "2026-12", status: "absent" },
  ];
  const index = buildAttendanceIndex(records);
  assert.deepEqual(index.byDate.get("2026-12-10"), [records[0], records[1]]);
  assert.deepEqual(index.byMonth.get("2026-12"), [records[0], records[1], records[3]]);
  assert.deepEqual(index.byMemberMonth.get("one").get("2026-12"), [records[0], records[3]]);
  assert.strictEqual(index.byDate.get("2026-12-10")[0], records[0]);
  assert.equal(index.byMemberMonth.get("missing"), undefined);
  assert.equal(buildAttendanceIndex([]).byDate.size, 0);
});

test("large attendance histories produce the same complete date/month/member reports as filtering", () => {
  const records = Array.from({ length: 60000 }, (_, i) => {
    const month = `2026-${String(1 + (i % 12)).padStart(2, "0")}`;
    return { id: String(i), memberId: `member-${i % 400}`, date: `${month}-${String(1 + (i % 28)).padStart(2, "0")}`, ...(i % 2 ? { month } : {}), status: "present" };
  });
  const index = buildAttendanceIndex(records);
  const month = "2026-12";
  const day = "2026-12-12";
  const memberId = "member-11";
  assert.deepEqual(index.byDate.get(day), records.filter((record) => record.date === day));
  assert.deepEqual(index.byMonth.get(month), records.filter((record) => (record.month || record.date.slice(0, 7)) === month));
  assert.deepEqual(index.byMemberMonth.get(memberId).get(month), records.filter((record) => record.memberId === memberId && (record.month || record.date.slice(0, 7)) === month));
  assert.equal([...index.byMonth.values()].reduce((sum, rows) => sum + rows.length, 0), records.length);
});
